"""Check the hook relay: every acceptance check, in-process, no network, no keys.

Usage: cd services/hook-relay && uv sync && .venv/bin/python -I check.py
Starts the relay app and a fake Lois endpoint on 127.0.0.1 (free ports), with made-up
secrets and settings in a temporary folder. Prints one line per check; exits 0 when all pass.
"""

import asyncio
import base64
import contextlib
import hashlib
import hmac
import json
import os
import logging
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, PlainTextResponse
from starlette.routing import Route

from hook_relay.app import create_app, server_config, setup_logging
from hook_relay.forward import FIELDS
from hook_relay.settings import Settings
from hook_relay.sources import stripe as stripe_source
from hook_relay.sources import basecamp, calendar, gmail, telegram, tuff_names

HERE = Path(__file__).resolve().parent
# Made-up secrets and texts. None of them may ever appear in the log.
ROUTINE_KEY = "rk-fixture-6d1f0c9a2b"
ROUTINE_PATH = "routine-fixture-93be41"
HEALTH_TOKEN = "ht-fixture-5a7e22c0d4"
SEGMENT = "seg-fixture-c81f3b77e0"
TITLE = "Fixture title Pelican-2741"
SUMMARY = "Fixture summary Quokka-7713"
PAYLOAD_TEXT = "Fixture payload Marmot-5590"
GAP = 0.3
# Basecamp fixtures: made-up ids and names.
BC_SECRET = "bcs-fixture-0f4e9a17c3"
BC_PROJECT = "11111111"
BC_PROJECT_TWO = "22222222"
BC_UNLISTED = "33333333"
LOIS_ID = 99999999
CLARK_ID = 88888888
BC_ROUTINE_PATH = "routine-fixture-bc-7e21d0"
BC_TITLE = "Fixture todo Narwhal-4418"
BASECAMP_TOML = f"""
[basecamp]
lois_person_id = {LOIS_ID}
dropped_endings = ["_subscribers_changed", "_copied"]
[[basecamp.projects]]
id = {BC_PROJECT}
name = "Fixture Client One"
[[basecamp.projects]]
id = {BC_PROJECT_TWO}
name = "Fixture Client Two"
"""

results = []


def check(name, ok, detail=""):
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'}  {name}{'  (' + detail + ')' if detail else ''}")


class Capture(logging.Handler):
    def __init__(self):
        super().__init__()
        self.lines: list[str] = []
        self.setFormatter(logging.Formatter("%(levelname)s %(name)s %(message)s"))

    def emit(self, record):
        self.lines.append(self.format(record))

    def text(self) -> str:
        return "\n".join(self.lines)


LOG = Capture()


class FakeLois:
    """A routine endpoint like Grok Bot's: 200 {"success":true,"runUuid":...}, or failures on demand."""

    def __init__(self):
        self.got: list[dict] = []  # accepted forwards: time, auth header, body
        self.attempts = 0
        self.fail_next = 0
        self.always_fail = False
        self.fail_ids: dict[str, int] = {}  # event_id -> failures left for that event
        self.app = Starlette(routes=[Route("/hooks/{name}", self.receive, methods=["POST"])])

    async def receive(self, request: Request):
        self.attempts += 1
        body = await request.json()
        if self.fail_ids.get(body.get("event_id"), 0) > 0:
            self.fail_ids[body["event_id"]] -= 1
            return JSONResponse({"success": False}, status_code=503)
        if self.always_fail or self.fail_next > 0:
            self.fail_next = max(0, self.fail_next - 1)
            return JSONResponse({"success": False}, status_code=503)
        self.got.append({"at": time.monotonic(), "auth": request.headers.get("authorization"), "body": body})
        return JSONResponse({"success": True, "runUuid": f"run-{len(self.got)}"})

    def ids(self) -> list[str]:
        return [g["body"].get("event_id") for g in self.got]


@contextlib.asynccontextmanager
async def serve(app):
    server = uvicorn.Server(server_config(app, 0))
    task = asyncio.create_task(server.serve())
    while not server.started:
        if task.done():
            raise RuntimeError("server did not start")
        await asyncio.sleep(0.01)
    port = server.servers[0].sockets[0].getsockname()[1]
    try:
        yield f"http://127.0.0.1:{port}"
    finally:
        server.should_exit = True
        await task


@contextlib.asynccontextmanager
async def relay(folder: Path, lois_url: str, routine=True, extra_toml="", extra_env=None, tables=None, **timings):
    """Start the relay with made-up secrets and a settings file in `folder`.

    extra_env adds secrets; extra_toml or tables ({"gmail": {...}}) add source tables to the settings file.
    """
    settings = {
        "state_dir": str(folder / "state"),
        "public_base_url": "https://relay.example.test/hooks",
        "forward_gap_seconds": 0.01,
        "retry_first_delay_seconds": 0.05,
        "retry_max_delay_seconds": 0.2,
        "retry_window_seconds": 10,
    } | timings
    lines = ["[relay]"] + [f"{k} = {json.dumps(v)}" for k, v in settings.items()]
    for table, values in (tables or {}).items():
        lines += [f"[{table}]"] + [f"{k} = {json.dumps(v)}" for k, v in values.items()]
    (folder / "hook-relay.toml").write_text("\n".join(lines) + "\n" + extra_toml)
    env = {
        "HOOK_RELAY_CONFIG": str(folder / "hook-relay.toml"),
        "HOOK_RELAY_HEALTH_TOKEN": HEALTH_TOKEN,
        "HOOK_RELAY_GENERIC_SEGMENT": SEGMENT,
    }
    if routine:
        env["HOOK_RELAY_TEST_ROUTINE_URL"] = f"{lois_url}/hooks/{ROUTINE_PATH}"
        env["HOOK_RELAY_TEST_ROUTINE_KEY"] = ROUTINE_KEY
    env |= extra_env or {}
    async with serve(create_app(Settings.load(env))) as url:
        async with httpx.AsyncClient(base_url=url) as http:
            yield http


def basecamp_env(lois_url: str) -> dict:
    return {
        "HOOK_RELAY_BASECAMP_SECRET": BC_SECRET,
        "HOOK_RELAY_BASECAMP_ROUTINE_URL": f"{lois_url}/hooks/{BC_ROUTINE_PATH}",
        "HOOK_RELAY_BASECAMP_ROUTINE_KEY": ROUTINE_KEY,
    }


def delivery(delivery_id: int, kind="todo_completed", creator_id=12345, bucket=BC_PROJECT) -> dict:
    """Shaped after the payload on Basecamp's webhooks page (bc3-api, sections/webhooks.md)."""
    return {
        "id": delivery_id,
        "kind": kind,
        "details": {},
        "created_at": "2026-11-10T09:15:42.367-05:00",
        "recording": {
            "id": 70000001,
            "status": "active",
            "created_at": "2026-11-09T10:00:00.000-05:00",
            "updated_at": "2026-11-10T09:15:42.367-05:00",
            "title": BC_TITLE,
            "type": "Todo",
            "url": f"https://3.basecampapi.com/1000001/buckets/{bucket}/todos/70000001.json",
            "app_url": f"https://3.basecamp.com/1000001/buckets/{bucket}/todos/70000001",
            "content": PAYLOAD_TEXT,
            "parent": {"id": 70000000, "title": "Fixture list", "type": "Todolist"},
            "bucket": {"id": int(bucket), "name": "Fixture Client One", "type": "Project"},
            "creator": {"id": creator_id, "name": "Pat Fixture"},
        },
        "creator": {"id": creator_id, "name": "Pat Fixture", "email_address": "pat@example.test"},
    }


def event(event_id: str, **extra) -> dict:
    return {
        "source": "generic",
        "kind": "test_event",
        "occurred_at": "2026-11-10T12:00:00Z",
        "project_hint": "12345678",
        "title": TITLE,
        "summary": SUMMARY,
        "url": "https://example.test/items/1",
        "actor": "Test Person",
        "event_id": event_id,
    } | extra


async def health(http, token=HEALTH_TOKEN):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return await http.get("/health", headers=headers)


async def until(condition, timeout=5.0) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if condition():
            return True
        await asyncio.sleep(0.02)
    return condition()


def log_has(*parts) -> bool:
    return any(all(p in line for p in parts) for line in LOG.lines)


async def main():
    tmp = Path(tempfile.mkdtemp(prefix="hook-relay-check-"))
    try:
        await run_checks(tmp)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if all(results) else 1)


async def run_checks(tmp: Path):
    lois = FakeLois()
    async with serve(lois.app) as lois_url:
        # 1. Forward, and health with and without the token.
        folder = tmp / "forward"
        folder.mkdir()
        async with relay(folder, lois_url) as http:
            r = await http.post(f"/generic/{SEGMENT}", json=event("ev-1", payload={"text": PAYLOAD_TEXT}))
            await until(lambda: len(lois.got) == 1)
            await asyncio.sleep(0.2)
            got = lois.got[0] if lois.got else {}
            check("generic event is queued", r.status_code == 200 and r.json() == {"status": "queued"}, r.text)
            check("generic event reaches Lois once", len(lois.got) == 1, f"got {len(lois.got)}")
            check("forward carries the bearer key", got.get("auth") == f"Bearer {ROUTINE_KEY}")
            body = got.get("body", {})
            check("forward body is exactly the nine fields", sorted(body) == sorted(FIELDS), str(sorted(body)))
            check("forward body keeps the event's values", body == event("ev-1"))
            check("log names the runUuid", log_has("forwarded", "event_id=ev-1", "runUuid=run-1"))

            r = await health(http, token=None)
            check("health without the token answers 401", r.status_code == 401, str(r.status_code))
            r = await health(http, token="wrong")
            check("health with a wrong token answers 401", r.status_code == 401, str(r.status_code))
            r = await health(http)
            h = r.json() if r.status_code == 200 else {}
            g = h.get("sources", {}).get("generic", {})
            check("health with the token answers 200", r.status_code == 200, str(r.status_code))
            check("health shows the source as configured", g.get("configured") is True and g.get("routine") == "TEST")
            check("health shows last received and forwarded time",
                  bool(g.get("last_received")) and bool(g.get("last_forwarded")), json.dumps(g))
            check("health shows an empty lost list and nothing waiting", h.get("lost") == [] and h.get("waiting") == 0)

            # 2. Wrong segment and invalid bodies forward nothing.
            before = lois.attempts
            r = await http.post("/generic/not-the-segment", json=event("ev-wrong"))
            check("wrong segment answers 404", r.status_code == 404, str(r.status_code))
            check("wrong segment is logged as dropped", log_has("dropped", "reason=wrong path segment"))
            r = await http.post(f"/generic/{SEGMENT}", content=b"{not json", headers={"content-type": "application/json"})
            check("body that is not JSON answers 400", r.status_code == 400, str(r.status_code))
            check("body that is not JSON is logged as dropped", log_has("dropped", "reason=invalid body: body is not JSON"))
            incomplete = event("ev-incomplete")
            del incomplete["summary"]
            r = await http.post(f"/generic/{SEGMENT}", json=incomplete)
            check("body missing a field answers 400", r.status_code == 400, str(r.status_code))
            check("body missing a field is logged with the field",
                  log_has("dropped", "reason=invalid body: missing field summary"))
            r = await http.post(f"/generic/{SEGMENT}", json=event("ev-baddate", occurred_at="not-a-date"))
            check("occurred_at that is not a UTC time answers 400",
                  r.status_code == 400 and log_has("dropped", "reason=invalid body: field occurred_at"), r.text)
            await asyncio.sleep(0.2)
            check("dropped requests forward nothing", lois.attempts == before, f"{lois.attempts - before} sent")

            # 3. Duplicates, within one run.
            await http.post(f"/generic/{SEGMENT}", json=event("ev-dup"))
            r = await http.post(f"/generic/{SEGMENT}", json=event("ev-dup"))
            await until(lambda: "ev-dup" in lois.ids())
            await asyncio.sleep(0.2)
            check("second copy is dropped as duplicate",
                  r.json() == {"status": "dropped", "reason": "duplicate"} and log_has("dropped", "event_id=ev-dup", "reason=duplicate"))
            check("same event_id is forwarded once", lois.ids().count("ev-dup") == 1, str(lois.ids().count("ev-dup")))

        # ... and across a restart (same state folder).
        async with relay(folder, lois_url) as http:
            r = await http.post(f"/generic/{SEGMENT}", json=event("ev-dup"))
            await asyncio.sleep(0.2)
            check("same event_id is dropped after a restart",
                  r.json().get("reason") == "duplicate" and lois.ids().count("ev-dup") == 1)
            g = (await health(http)).json()["sources"]["generic"]
            check("last forwarded time survives a restart", bool(g.get("last_forwarded")))

        # 4. One at a time, in order, with the gap.
        folder = tmp / "queue"
        folder.mkdir()
        lois.got.clear()
        async with relay(folder, lois_url, forward_gap_seconds=GAP) as http:
            ids = ["ev-q1", "ev-q2", "ev-q3"]
            await asyncio.gather(*(http.post(f"/generic/{SEGMENT}", json=event(i)) for i in ids))
            waiting = (await health(http)).json().get("waiting")
            check("health shows the events that wait", isinstance(waiting, int) and waiting >= 2, f"waiting={waiting}")
            await until(lambda: len(lois.got) == 3, timeout=5)
            received = [line.split("event_id=")[1].split()[0] for line in LOG.lines
                        if "received source=generic" in line and "event_id=ev-q" in line]
            check("three events arrive in the order received", lois.ids() == received and len(received) == 3,
                  f"sent={lois.ids()} received={received}")
            gaps = [b["at"] - a["at"] for a, b in zip(lois.got, lois.got[1:])]
            check(f"each forward waits at least the gap ({GAP}s)", len(gaps) == 2 and min(gaps) >= GAP - 0.01,
                  ", ".join(f"{x:.2f}s" for x in gaps))
            waiting = (await health(http)).json().get("waiting")
            check("health shows nothing waiting after", waiting == 0, f"waiting={waiting}")

        # 5. Failing twice, then succeeding.
        folder = tmp / "retry"
        folder.mkdir()
        lois.got.clear()
        async with relay(folder, lois_url) as http:
            lois.fail_next = 2
            await http.post(f"/generic/{SEGMENT}", json=event("ev-retry"))
            await until(lambda: "ev-retry" in lois.ids())
            await asyncio.sleep(0.3)
            retries = [line for line in LOG.lines if "retry source=" in line and "event_id=ev-retry" in line]
            check("event arrives exactly once after two failures", lois.ids() == ["ev-retry"], str(lois.ids()))
            check("log shows both retries", len(retries) == 2 and "try=1" in retries[0] and "try=2" in retries[1],
                  f"{len(retries)} retry lines")

        # 6. Failing for the whole retry window.
        folder = tmp / "lost"
        folder.mkdir()
        lois.got.clear()
        async with relay(folder, lois_url, retry_window_seconds=0.5) as http:
            lois.always_fail = True
            await http.post(f"/generic/{SEGMENT}", json=event("ev-lost"))
            await until(lambda: log_has("lost source=", "event_id=ev-lost"))
            lois.always_fail = False
            h = (await health(http)).json()
            lost = [x for x in h.get("lost", []) if x.get("event_id") == "ev-lost"]
            check("event failing for the whole window is on the lost list",
                  len(lost) == 1 and lost[0]["source"] == "generic", json.dumps(h.get("lost")))
            check("nothing reaches Lois for the lost event", "ev-lost" not in lois.ids())
            check("health shows nothing waiting once it is lost", h.get("waiting") == 0)
            r = await http.post(f"/generic/{SEGMENT}", json=event("ev-lost"))
            await until(lambda: "ev-lost" in lois.ids())
            check("a later copy of a lost event is forwarded", r.json() == {"status": "queued"} and lois.ids() == ["ev-lost"],
                  f"{r.text} {lois.ids()}")

        # ... and the lost list survives a restart.
        async with relay(folder, lois_url, retry_window_seconds=0.5) as http:
            lost = [x for x in (await health(http)).json().get("lost", []) if x.get("event_id") == "ev-lost"]
            check("lost list survives a restart", len(lost) == 1, json.dumps(lost))
        state = folder / "state"
        check("state folder and file are private to the account",
              state.stat().st_mode & 0o777 == 0o700 and (state / "relay.sqlite").stat().st_mode & 0o777 == 0o600,
              f"{oct(state.stat().st_mode & 0o777)} {oct((state / 'relay.sqlite').stat().st_mode & 0o777)}")

        # 6b. Time waiting in the queue does not use up the retry window.
        folder = tmp / "window"
        folder.mkdir()
        lois.got.clear()
        async with relay(folder, lois_url, forward_gap_seconds=0.3, retry_window_seconds=0.5) as http:
            lois.fail_ids["ev-w3"] = 1
            for i in ("ev-w1", "ev-w2", "ev-w3"):
                await http.post(f"/generic/{SEGMENT}", json=event(i))
            await until(lambda: "ev-w3" in lois.ids() or log_has("lost source=", "event_id=ev-w3"), timeout=5)
            check("retry window starts at the first send, not on arrival",
                  "ev-w3" in lois.ids() and not log_has("lost source=", "event_id=ev-w3"), str(lois.ids()))

        # 7. No routine configured for TEST.
        folder = tmp / "unconfigured"
        folder.mkdir()
        before = lois.attempts
        async with relay(folder, lois_url, routine=False) as http:
            check("relay starts with no routine configured", True)
            r = await http.post(f"/generic/{SEGMENT}", json=event("ev-unconf"))
            await asyncio.sleep(0.2)
            check("event is dropped as not configured",
                  r.json().get("reason") == "not configured" and log_has("dropped", "event_id=ev-unconf", "reason=not configured"))
            check("nothing is forwarded without a routine", lois.attempts == before)
            g = (await health(http)).json()["sources"]["generic"]
            check("health reports the source as not configured", g.get("configured") is False, json.dumps(g))

        # 8. Basecamp source.
        await basecamp_checks(tmp, lois, lois_url)
        # 11-12. The Gmail and Telegram sources, with canned Google and gateway answers.
        await gmail_checks(tmp, lois, lois_url)
        await telegram_checks(tmp, lois, lois_url)
        await calendar_checks(tmp, lois, lois_url)

        # 9. The signed sources: GitHub, Vercel, Stripe.
        await signed_source_checks(tmp, lois, lois_url)
        await tuff_checks(tmp)
        await tuff_claude_checks(tmp)
        await tuff_names_checks(tmp)

    # 7b. Timings that make no forwarding policy stop the start.
    for name, value in (("forward_gap_seconds", "-1"), ("retry_window_seconds", "0"), ("retry_first_delay_seconds", "inf")):
        bad = tmp / f"bad-{name}.toml"
        bad.write_text(f"[relay]\n{name} = {value}\n")
        try:
            Settings.load({"HOOK_RELAY_CONFIG": str(bad)})
            refused = False
        except ValueError:
            refused = True
        check(f"setting {name} = {value} is refused", refused)

    for value in ("1", "2.5", '"3"', "true"):
        bad = tmp / "bad-burst_min.toml"
        bad.write_text(f"[relay]\nburst_min = {value}\n")
        try:
            Settings.load({"HOOK_RELAY_CONFIG": str(bad)})
            refused = False
        except ValueError:
            refused = True
        check(f"setting burst_min = {value} is refused", refused)

    # 8. The log holds no payload text and no key.
    text = LOG.text()
    leaks = [name for name, value in (
        ("routine key", ROUTINE_KEY), ("routine URL", ROUTINE_PATH), ("health token", HEALTH_TOKEN),
        ("path segment", SEGMENT), ("title", TITLE), ("summary", SUMMARY), ("payload text", PAYLOAD_TEXT),
        ("Basecamp secret", BC_SECRET), ("Basecamp segment", basecamp.segment(BC_SECRET, BC_PROJECT)),
        ("Basecamp routine URL", BC_ROUTINE_PATH), ("Basecamp title", BC_TITLE), ("creator name", "Pat Fixture"),
        *SOURCE_SECRETS,
    ) if value in text]
    check("log holds no payload text and no key", not leaks and len(LOG.lines) > 10, ", ".join(leaks) or f"{len(LOG.lines)} lines")

    # 9. Records.
    readme = (HERE / "README.md").read_text() if (HERE / "README.md").is_file() else ""
    needed = ["HOOK_RELAY_HEALTH_TOKEN", "HOOK_RELAY_GENERIC_SEGMENT", "HOOK_RELAY_TEST_ROUTINE_URL",
              "HOOK_RELAY_TEST_ROUTINE_KEY", "public_base_url", "forward_gap_seconds", "retry_window_seconds", "burst_min", "many_changes",
              "check.py", "/health", "/generic/"]
    missing = [n for n in needed if n not in readme]
    check("README names the settings, secrets and the check", not missing, ", ".join(missing))
    needed = ["/basecamp/<project_id>/<segment>", "HOOK_RELAY_BASECAMP_SECRET", "HOOK_RELAY_BASECAMP_ROUTINE_URL",
              "HOOK_RELAY_BASECAMP_ROUTINE_KEY", "projects", "lois_person_id", "dropped_endings", "basecamp-urls.sh"]
    missing = [n for n in needed if n not in readme]
    check("README describes the Basecamp route, settings and secret", not missing, ", ".join(missing))
    records_checks()
    basecamp_add_checks()
    check("README describes basecamp-add-project.sh", "basecamp-add-project.sh" in readme)
    services = HERE.parent / "README.md"
    check("services/README.md has the relay's row", services.is_file() and "| `hook-relay/` |" in services.read_text())

    # 10. Nothing outside services/hook-relay/, services/README.md, Lois's prompts and the glossary
    # changes (against main): a relay change often comes with the matching rule in Lois's texts.
    changed = changed_files()
    if changed is None:
        print("SKIP  only relay files changed  (no git checkout with a main branch)")
    else:
        allowed = ("services/hook-relay/", "prompts/lois/")
        outside = [f for f in changed if not (f.startswith(allowed) or f in ("services/README.md", "GLOSSARY.md"))]
        check("only relay files changed", not outside, ", ".join(outside))


def basecamp_add_checks():
    """basecamp-add-project.sh: the project id from an id or a link, and the settings edit."""
    import tomllib

    from hook_relay.sources import basecamp_add as add

    check("add: id from an id", add.project_id(" 48637124 ") == "48637124")
    check("add: id from a project link", add.project_id("https://3.basecamp.com/1/projects/48637124") == "48637124")
    check("add: id from a link inside the project",
          add.project_id("https://3.basecamp.com/1/buckets/48637124/todos/99") == "48637124")
    try:
        add.project_id("CPC-R")
        check("add: a name is refused", False)
    except add.Stop:
        check("add: a name is refused", True)
    text = (
        "[relay]\nforward_gap_seconds = 60\n\n[basecamp]\nlois_person_id = 1\n\n"
        "# One entry per project.\n[[basecamp.projects]]\nid = 11\nname = \"One\"\n\n"
        "# Client repositories.\n[github]\nrepositories = [\"a/b\"]\n"
    )
    name = 'Two "quoted" \u00e9 \U0001f600'
    new = add.with_project(text, "22", name)
    data = tomllib.loads(new) if new else {}
    check("add: the project is added after the last one",
          data.get("basecamp", {}).get("projects") == [{"id": 11, "name": "One"}, {"id": 22, "name": name}]
          and new.index("id = 22") < new.index("# Client repositories."))
    check("add: everything else stays", data.get("github") == {"repositories": ["a/b"]}
          and data.get("relay") == {"forward_gap_seconds": 60} and data["basecamp"]["lois_person_id"] == 1)
    check("add: a listed project is not added twice", add.with_project(new, "22", name) is None)
    first = add.with_project("[basecamp]\nlois_person_id = 1\n\n[github]\nrepositories = []\n", "33", "Three")
    check("add: the first project is added", tomllib.loads(first)["basecamp"]["projects"] == [{"id": 33, "name": "Three"}])
    try:
        add.with_project("[github]\nrepositories = []\n", "33", "Three")
        check("add: no [basecamp] table stops", False)
    except add.Stop:
        check("add: no [basecamp] table stops", True)
    # wl-copy leaves a child that keeps its output open; the copy must not wait for it (hung on 2026-11-14).
    import os, stat, tempfile, time
    with tempfile.TemporaryDirectory() as bin_dir:
        fake = Path(bin_dir) / "wl-copy"
        fake.write_text("#!/bin/sh\ncat >/dev/null\nsleep 30 &\nexit 0\n")
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        old_path = os.environ.get("PATH", "")
        os.environ["PATH"] = f"{bin_dir}:{old_path}"
        try:
            began = time.monotonic()
            copied = add.copy("hello")
            check("add: the copy does not wait for wl-copy's child", copied and time.monotonic() - began < 5)
        finally:
            os.environ["PATH"] = old_path


async def basecamp_checks(tmp: Path, lois: FakeLois, lois_url: str):
    folder = tmp / "basecamp"
    folder.mkdir()
    lois.got.clear()
    path = basecamp.path(BC_SECRET, BC_PROJECT)
    async with relay(folder, lois_url, extra_toml=BASECAMP_TOML, extra_env=basecamp_env(lois_url)) as http:
        g = (await health(http)).json()["sources"].get("basecamp", {})
        check("health shows Basecamp configured with routine BASECAMP",
              g.get("configured") is True and g.get("routine") == "BASECAMP", json.dumps(g))

        # Forwarded once, with the nine fields.
        r = await http.post(path, json=delivery(5001))
        await until(lambda: "basecamp-5001" in lois.ids())
        await asyncio.sleep(0.2)
        check("Basecamp todo_completed answers 200 queued", r.status_code == 200 and r.json() == {"status": "queued"},
              r.text)
        got = [x for x in lois.got if x["body"].get("event_id") == "basecamp-5001"]
        expected = {
            "source": "basecamp",
            "kind": "todo_completed",
            "occurred_at": "2026-11-10T14:15:42Z",
            "project_hint": BC_PROJECT,
            "title": BC_TITLE,
            "summary": "Pat Fixture: todo_completed on Todo",
            "url": f"https://3.basecamp.com/1000001/buckets/{BC_PROJECT}/todos/70000001",
            "actor": "Pat Fixture",
            "event_id": "basecamp-5001",
        }
        body = got[0]["body"] if got else {}
        check("Basecamp delivery is forwarded once", len(got) == 1, f"got {len(got)}")
        check("Basecamp forward carries the nine fields as mapped", body == expected, json.dumps(body))
        check("Basecamp forward goes to its routine with its key",
              bool(got) and got[0]["auth"] == f"Bearer {ROUTINE_KEY}")

        # Loop guard.
        before = lois.attempts
        r = await http.post(path, json=delivery(5002, creator_id=LOIS_ID))
        check("delivery by Lois answers 200 dropped", r.status_code == 200 and r.json().get("status") == "dropped",
              r.text)
        check("delivery by Lois is logged as loop guard",
              log_has("dropped source=basecamp", "event_id=basecamp-5002", "reason=loop guard"))
        for i, kind in ((5011, "kanban_card_assignment_changed"), (5012, "kanban_card_moved"), (5013, "comment_created")):
            r = await http.post(path, json=delivery(i, kind=kind, creator_id=CLARK_ID))
            await until(lambda i=i: f"basecamp-{i}" in lois.ids())
            check(f"{kind} by Clark (Claude Code, not Lois) is forwarded",
                  r.status_code == 200 and r.json().get("status") == "queued" and f"basecamp-{i}" in lois.ids(), r.text)

        # Dropped kinds.
        for i, kind in ((5003, "message_subscribers_changed"), (5004, "todo_copied")):
            r = await http.post(path, json=delivery(i, kind=kind))
            check(f"{kind} answers 200 dropped", r.status_code == 200 and r.json().get("status") == "dropped", r.text)

        # Basecamp's retries: the same delivery three times.
        rs = [await http.post(path, json=delivery(5005)) for _ in range(3)]
        await until(lambda: "basecamp-5005" in lois.ids())
        await asyncio.sleep(0.2)
        check("same delivery sent three times answers 200 each time", all(x.status_code == 200 for x in rs))
        check("same delivery sent three times is forwarded once", lois.ids().count("basecamp-5005") == 1,
              str(lois.ids().count("basecamp-5005")))

        # Path and project checks.
        r = await http.post(f"/basecamp/{BC_PROJECT}/{'0' * 32}", json=delivery(5006))
        check("Basecamp wrong segment answers 404", r.status_code == 404, str(r.status_code))
        r = await http.post(f"/basecamp/{BC_PROJECT}/{basecamp.segment(BC_SECRET, BC_PROJECT_TWO)}",
                            json=delivery(5007))
        check("another project's segment answers 404", r.status_code == 404, str(r.status_code))
        r = await http.post(path, json=delivery(5008, bucket=BC_PROJECT_TWO))
        check("right segment with another project's bucket.id answers 200 dropped",
              r.status_code == 200 and r.json().get("reason") == "other project", r.text)
        r = await http.post(basecamp.path(BC_SECRET, BC_UNLISTED), json=delivery(5009, bucket=BC_UNLISTED))
        check("project not in the list answers 200 dropped",
              r.status_code == 200 and r.json().get("reason") == "project not listed", r.text)
        r = await http.post(path, content=b"{not json", headers={"content-type": "application/json"})
        check("right segment with a body that is not JSON answers 200 dropped",
              r.status_code == 200 and r.json().get("status") == "dropped", r.text)
        await asyncio.sleep(0.2)
        sent = lois.attempts - before - 4  # minus the forwards of basecamp-5011 to 5013 (Clark) and basecamp-5005
        check("dropped Basecamp deliveries forward nothing", sent == 0, f"{sent} extra sent")

        # The URL command.
        lines = basecamp.urls(create_settings(folder, lois_url))
        check("URL command prints one line per listed project", len(lines) == 2
              and lines[0].startswith(f"{BC_PROJECT}\tFixture Client One\t")
              and lines[1].startswith(f"{BC_PROJECT_TWO}\tFixture Client Two\t"), "\n".join(lines))
        accepted = []
        for n, line in enumerate(lines):
            pid, _, url = line.split("\t")
            prefix = "https://relay.example.test/hooks"
            r = await http.post(url.removeprefix(prefix), json=delivery(5100 + n, bucket=pid))
            accepted.append(url.startswith(prefix + "/basecamp/") and r.json() == {"status": "queued"})
        check("each printed URL is accepted by the route", accepted == [True, True], str(accepted))

    # Bursts: structure events of one project that wait together leave as one event.
    folder = tmp / "basecamp-burst"
    folder.mkdir()
    lois.got.clear()
    path_two = basecamp.path(BC_SECRET, BC_PROJECT_TWO)
    async with relay(folder, lois_url, extra_toml=BASECAMP_TOML, extra_env=basecamp_env(lois_url),
                     forward_gap_seconds=0.6) as http:
        await http.post(path, json=delivery(5400))
        await until(lambda: "basecamp-5400" in lois.ids())
        # These wait for the gap: five structure events and a comment of project one, two events of project two.
        late = delivery(5403, kind="todo_created") | {"created_at": "2026-11-10T09:20:00.000-05:00"}
        for d in (delivery(5401), delivery(5402), late, delivery(5404, kind="comment_created"),
                  delivery(5405, kind="todo_moved_in"), delivery(5406, kind="comment_moved_in")):
            await http.post(path, json=d)
        for n in (5407, 5408):
            await http.post(path_two, json=delivery(n, bucket=BC_PROJECT_TWO))
        again = await http.post(path, json=delivery(5402))
        await until(lambda: len(lois.got) == 5, timeout=8)
        await asyncio.sleep(0.3)
        ids = lois.ids()
        check("a burst leaves as one event; a comment and another project's two events leave alone",
              ids == ["basecamp-5400", "basecamp-burst-5401-5", "basecamp-5404", "basecamp-5407", "basecamp-5408"],
              str(ids))
        burst = next((g["body"] for g in lois.got if g["body"].get("kind") == "many_changes"), {})
        expected = {
            "source": "basecamp",
            "kind": "many_changes",
            "occurred_at": "2026-11-10T14:20:00Z",
            "project_hint": BC_PROJECT,
            "title": "5 changes",
            "summary": "Pat Fixture: 5 changes from 2026-11-10T14:15:42Z to 2026-11-10T14:20:00Z: "
                       "2 todo_completed, 1 todo_created, 1 todo_moved_in, 1 comment_moved_in",
            "url": f"https://3.basecamp.com/1000001/projects/{BC_PROJECT}",
            "actor": "Pat Fixture",
            "event_id": "basecamp-burst-5401-5",
        }
        check("the burst event carries the nine fields: count, kinds, last time, project link", burst == expected,
              json.dumps(burst))
        check("a burst is logged with its count", log_has("merged source=basecamp", "events=5", "basecamp-burst-5401-5"))
        check("a repeat of an event that waits in a burst is dropped", again.json().get("reason") == "duplicate", again.text)
        r = await http.post(path, json=delivery(5405, kind="todo_moved_in"))
        waiting = (await health(http)).json().get("waiting")
        check("after the burst its events count as seen and nothing waits",
              r.json().get("reason") == "duplicate" and waiting == 0, f"{r.text} waiting={waiting}")

    # A burst that cannot be delivered ends on the lost list as one event.
    folder = tmp / "basecamp-burst-down"
    folder.mkdir()
    env = basecamp_env("http://127.0.0.1:9")
    async with relay(folder, lois_url, extra_toml=BASECAMP_TOML, extra_env=env, forward_gap_seconds=0.5,
                     retry_window_seconds=0.3) as http:
        for n in (5500, 5501, 5502, 5503):
            await http.post(path, json=delivery(n))
        await until(lambda: log_has("merged source=basecamp", "basecamp-burst-5501-3"), timeout=8)
        waiting = (await health(http)).json()["waiting"]
        check("a burst on its way counts its three events (and the first, waiting for its retry), not its own id too",
              waiting == 4, f"waiting={waiting}")
        await until(lambda: log_has("lost source=basecamp", "event_id=basecamp-burst-5501-3"), timeout=8)
        body = (await health(http)).json()
        check("a burst that fails ends on the lost list as one event, and nothing waits",
              any(x["event_id"] == "basecamp-burst-5501-3" for x in body["lost"]) and body["waiting"] == 0,
              f"waiting={body['waiting']} lost={[x['event_id'] for x in body['lost']]}")

    # A merge that fails never stops the worker: the events leave one by one.
    folder = tmp / "basecamp-burst-broken"
    folder.mkdir()
    lois.got.clear()
    real, basecamp.merged = basecamp.merged, lambda events: 1 / 0
    try:
        async with relay(folder, lois_url, extra_toml=BASECAMP_TOML, extra_env=basecamp_env(lois_url),
                         forward_gap_seconds=0.3) as http:
            for n in (5600, 5601, 5602, 5603):
                await http.post(path, json=delivery(n))
            await until(lambda: len(lois.got) == 4, timeout=8)
            waiting = (await health(http)).json()["waiting"]
            check("when a merge fails the events leave one by one and nothing waits",
                  lois.ids() == [f"basecamp-{n}" for n in (5600, 5601, 5602, 5603)] and waiting == 0
                  and log_has("merge failed source=basecamp"), f"{lois.ids()} waiting={waiting}")
    finally:
        basecamp.merged = real

    # Lois down: Basecamp still gets 200.
    folder = tmp / "basecamp-down"
    folder.mkdir()
    env = basecamp_env("http://127.0.0.1:9")  # nothing listens on the discard port
    async with relay(folder, lois_url, extra_toml=BASECAMP_TOML, extra_env=env, retry_window_seconds=0.3) as http:
        r = await http.post(path, json=delivery(5200))
        check("with Lois down the route still answers 200", r.status_code == 200 and r.json() == {"status": "queued"},
              r.text)
        await until(lambda: log_has("lost source=basecamp", "event_id=basecamp-5200"))
        check("with Lois down the event ends on the lost list",
              any(x["event_id"] == "basecamp-5200" for x in (await health(http)).json()["lost"]))

    # Without Lois's id the source is not configured and forwards nothing.
    folder = tmp / "basecamp-nolois"
    folder.mkdir()
    before = lois.attempts
    toml = BASECAMP_TOML.replace(f"lois_person_id = {LOIS_ID}\n", "")
    async with relay(folder, lois_url, extra_toml=toml, extra_env=basecamp_env(lois_url)) as http:
        g = (await health(http)).json()["sources"]["basecamp"]
        r = await http.post(path, json=delivery(5300))
        await asyncio.sleep(0.2)
        check("without Lois's id Basecamp is not configured and drops with 200",
              g["configured"] is False and r.status_code == 200 and r.json().get("reason") == "not configured"
              and lois.attempts == before, r.text)
        try:
            basecamp.urls(create_settings(folder, lois_url))
            refused = False
        except SystemExit:
            refused = True
        check("without Lois's id the URL command prints no URLs", refused)


def create_settings(folder: Path, lois_url: str) -> Settings:
    return Settings.load({"HOOK_RELAY_CONFIG": str(folder / "hook-relay.toml")} | basecamp_env(lois_url))
# --- Gmail and Telegram ---------------------------------------------------------------------

GMAIL_SEGMENT = "gseg-fixture-0b7d55e1a9"
GMAIL_TOPIC = "projects/example-project/topics/gmail-fixture"
GMAIL_SUBJECT = "Fixture subject Narwhal-3318"
GMAIL_SNIPPET = "Fixture snippet Axolotl-8846"
GMAIL_OWNER = "owner@owner.example"
TG_TOKEN = "tg-fixture-71c0e5aa94"
TG_TEXT = "Fixture message text Pangolin-4402"
SOURCE_SECRETS = (
    ("gmail segment", GMAIL_SEGMENT), ("gmail subject", GMAIL_SUBJECT), ("gmail snippet", GMAIL_SNIPPET),
    ("telegram token", TG_TOKEN), ("telegram text", TG_TEXT),
    ("calendar segment", "cseg-fixture-4e19a0b7c2"), ("calendar channel token", "ctok-fixture-90d3f1e6a8"),
    ("calendar description", "Fixture agenda Okapi-6127"),
)
WHEN = datetime(2026, 11, 10, 12, 0, tzinfo=UTC)
# Gmail's health compares the expiry with the real clock, so the fake watch always ends a week from now.
WATCH_EXPIRES = datetime.now(UTC).replace(microsecond=0) + timedelta(days=7)
WATCH_EXPIRES_ISO = WATCH_EXPIRES.isoformat().replace("+00:00", "Z")


class FakeGmail:
    """Canned gws answers over a made-up mailbox whose history ids start at 100."""

    def __init__(self):
        self.calls: list[tuple[str, dict, dict | None]] = []
        self.history: list[tuple[int, dict]] = []
        self.last = 100
        self.fail_get: dict[str, str] = {}  # message id -> error code, once
        self.fail_history = ""  # error code of the next history list, once
        self.fail_watch = 0  # watch calls left to fail

    def add(self, mid, thread, labels, sender, subject=GMAIL_SUBJECT) -> int:
        self.last += 1
        self.history.append((self.last, {
            "id": mid, "threadId": thread, "labelIds": labels, "historyId": str(self.last),
            "snippet": f"{GMAIL_SNIPPET} {mid}", "sizeEstimate": 2048,
            "internalDate": str(int(WHEN.timestamp() * 1000)),
            "payload": {"mimeType": "multipart/alternative", "headers": [
                {"name": "From", "value": sender}, {"name": "Subject", "value": subject},
                {"name": "Date", "value": "Tue, 10 Nov 2026 12:00:00 +0000"},
            ]},
        }))
        return self.last

    async def call(self, settings, args, params, body=None):
        command = " ".join(args)
        self.calls.append((command, params, body))
        if command == "gmail users watch" and self.fail_watch > 0:
            self.fail_watch -= 1
            raise gmail.GwsError("503")
        if command == "gmail users watch":
            return {"historyId": "100", "expiration": str(int(WATCH_EXPIRES.timestamp() * 1000))}
        if command == "gmail users history list" and self.fail_history:
            code, self.fail_history = self.fail_history, ""
            raise gmail.GwsError(code)
        if command == "gmail users messages get" and params["id"] in self.fail_get:
            raise gmail.GwsError(self.fail_get.pop(params["id"]))
        if command == "gmail users history list":
            start = int(params["startHistoryId"])
            records = [{"id": str(h), "messages": [{"id": m["id"], "threadId": m["threadId"]}],
                        "messagesAdded": [{"message": {k: m[k] for k in ("id", "threadId", "labelIds")}}]}
                       for h, m in self.history if h > start]
            return {"history": records, "historyId": str(self.last)}
        if command == "gmail users messages get":
            for _, m in self.history:
                if m["id"] == params["id"]:
                    return json.loads(json.dumps(m))
            raise gmail.GwsError("404")
        raise gmail.GwsError("unexpected call")


def push(history_id: int) -> dict:
    note = json.dumps({"emailAddress": GMAIL_OWNER, "historyId": history_id}).encode()
    data = base64.urlsafe_b64encode(note).decode().rstrip("=")
    return {"message": {"data": data, "messageId": f"pm-{history_id}", "publishTime": "2026-11-10T12:00:00Z"},
            "subscription": "projects/example-project/subscriptions/gmail-fixture"}


def bodies(lois, source) -> list[dict]:
    return [g["body"] for g in lois.got if g["body"].get("source") == source]


async def gmail_checks(tmp: Path, lois, lois_url: str):
    real, real_delays, real_renew_retry = gmail.call_gws, gmail.RETRY_DELAYS, gmail.RENEW_RETRY_SECONDS
    gmail.RETRY_DELAYS = (0.4,)
    gmail.RENEW_RETRY_SECONDS = 0.2
    folder = tmp / "gmail"
    folder.mkdir()
    lois.got.clear()
    fake = FakeGmail()
    gmail.call_gws = fake.call
    env = {
        "HOOK_RELAY_GMAIL_SEGMENT": GMAIL_SEGMENT,
        "HOOK_RELAY_GMAIL_TOPIC": GMAIL_TOPIC,
        "HOOK_RELAY_GMAIL_ROUTINE_URL": f"{lois_url}/hooks/gmail-{ROUTINE_PATH}",
        "HOOK_RELAY_GMAIL_ROUTINE_KEY": ROUTINE_KEY,
    }
    try:
        async with relay(folder, lois_url, extra_env=env) as http:
            await until(lambda: any(c[0] == "gmail users watch" for c in fake.calls))
            watch = [c for c in fake.calls if c[0] == "gmail users watch"]
            check("gmail: with a topic, the renewal calls users.watch for it",
                  len(watch) == 1 and watch[0][2].get("topicName") == GMAIL_TOPIC, str(watch))
            g = (await health(http)).json()["sources"].get("gmail", {})
            check("gmail: health shows the watch expiry",
                  g.get("watch_expires") == WATCH_EXPIRES_ISO and g.get("configured") is True, json.dumps(g))

            async def send(history_id):
                return await http.post(f"/gmail/{GMAIL_SEGMENT}", json=push(history_id))

            # A Primary message from a client.
            r = await send(fake.add("m1", "t1", ["INBOX", "CATEGORY_PERSONAL", "UNREAD"], "Client Person <client@acme.example>"))
            check("gmail: a valid push answers 2xx at once", 200 <= r.status_code < 300, str(r.status_code))
            await until(lambda: bodies(lois, "gmail"))
            got = bodies(lois, "gmail")
            check("gmail: a Primary message forwards one message_received with the nine fields as mapped", got == [{
                "source": "gmail", "kind": "message_received", "occurred_at": "2026-11-10T12:00:00Z",
                "project_hint": "acme.example", "title": GMAIL_SUBJECT, "summary": "From Client Person",
                "url": f"https://mail.google.com/mail/u/{GMAIL_OWNER}/#all/t1", "actor": "Client Person",
                "event_id": "gmail-m1",
            }], json.dumps(got))
            gets = [c for c in fake.calls if c[0] == "gmail users messages get"]
            check("gmail: messages are read with metadata only",
                  gets and all(c[1].get("format") == "metadata" for c in gets), str(gets))

            # Promotions.
            await send(fake.add("m2", "t2", ["INBOX", "CATEGORY_PROMOTIONS", "UNREAD"], "Shop <deals@shop.example>"))
            await until(lambda: log_has("event_id=gmail-m2", "reason=labels"))
            await asyncio.sleep(0.2)
            check("gmail: a Promotions message forwards nothing", len(bodies(lois, "gmail")) == 1)
            check("gmail: the log names the labels",
                  log_has("dropped source=gmail", "event_id=gmail-m2", "CATEGORY_PROMOTIONS", "INBOX"))

            # Ovi's replies.
            await send(fake.add("m3", "t1", ["SENT"], "Ovi Owner <ovi@owner.example>", "Re: thread"))
            await until(lambda: len(bodies(lois, "gmail")) == 2)
            reply = bodies(lois, "gmail")[-1]
            check("gmail: Ovi's sent message in a remembered thread forwards one ovi_replied",
                  reply.get("kind") == "ovi_replied" and reply.get("event_id") == "gmail-m3"
                  and reply.get("project_hint") == "acme.example", json.dumps(reply))
            await send(fake.add("m4", "t9", ["SENT"], "Ovi Owner <ovi@owner.example>", "Hello"))
            await until(lambda: log_has("event_id=gmail-m4"))
            await asyncio.sleep(0.2)
            check("gmail: Ovi's sent message in an unknown thread forwards nothing",
                  len(bodies(lois, "gmail")) == 2 and log_has("dropped source=gmail", "event_id=gmail-m4"))

            # The same push twice (at once, then again later).
            hid = fake.add("m5", "t5", ["INBOX", "CATEGORY_PERSONAL"], "Other Client <x@beta.example>")
            await asyncio.gather(send(hid), send(hid))
            await until(lambda: "gmail-m5" in lois.ids())
            await send(hid)
            await asyncio.sleep(0.3)
            check("gmail: the same push delivered twice forwards once", lois.ids().count("gmail-m5") == 1,
                  str(lois.ids().count("gmail-m5")))

            # A passing read failure keeps the cursor, and the sync is retried without a new push.
            fake.fail_get["m6"] = "429"
            hid = fake.add("m6", "t6", ["INBOX", "CATEGORY_PERSONAL"], "Third Client <y@gamma.example>")
            await send(hid)
            await until(lambda: log_has("message get failed", "event_id=gmail-m6"))
            await asyncio.sleep(0.1)
            check("gmail: a passing read failure forwards nothing yet", "gmail-m6" not in lois.ids())
            await until(lambda: "gmail-m6" in lois.ids())
            await asyncio.sleep(0.2)
            check("gmail: the retry reads it without a new push and forwards it once",
                  lois.ids().count("gmail-m6") == 1 and log_has("sync retry source=gmail"),
                  str(lois.ids().count("gmail-m6")))

            # An expired cursor: start again from the push, and health shows the gap.
            fake.fail_history = "404"
            await send(fake.add("m7", "t7", ["INBOX", "CATEGORY_PROMOTIONS"], "Shop <deals@shop.example>"))
            await until(lambda: log_has("cursor too old source=gmail"))
            g = (await health(http)).json()["sources"].get("gmail", {})
            check("gmail: an expired cursor shows the gap on health", bool(g.get("history_gap")), json.dumps(g))

            r = await http.post("/gmail/not-the-segment", json=push(hid))
            check("gmail: a wrong segment answers 404", r.status_code == 404, str(r.status_code))
            r = await http.post(f"/gmail/{GMAIL_SEGMENT}", content=b"x" * (gmail.MAX_PUSH_BYTES + 1))
            check("gmail: a push body over the limit answers 413", r.status_code == 413, str(r.status_code))
            r = await http.post(f"/gmail/{GMAIL_SEGMENT}", json={"message": {"data": "not base64!"}})
            check("gmail: a push that is not a Gmail push answers 400", r.status_code == 400, str(r.status_code))

        stored = b"".join(f.read_bytes() for f in (folder / "state").iterdir())
        forwarded = json.dumps([g["body"] for g in lois.got])
        leaks = [where for where, text in (("state file", stored.decode(errors="replace")), ("log", LOG.text()),
                                           ("forwarded event", forwarded)) if "Axolotl-8846" in text]
        check("gmail: no snippet in the state file, the log or the forwarded event", not leaks, ", ".join(leaks))

        # No topic: nothing is called and health says so.
        folder = tmp / "gmail-no-topic"
        folder.mkdir()
        fake = FakeGmail()
        gmail.call_gws = fake.call
        env_no_topic = {k: v for k, v in env.items() if k != "HOOK_RELAY_GMAIL_TOPIC"}
        async with relay(folder, lois_url, extra_env=env_no_topic) as http:
            await asyncio.sleep(0.3)
            g = (await health(http)).json()["sources"].get("gmail", {})
            check("gmail: with no topic, nothing is called", fake.calls == [], str(fake.calls))
            check("gmail: with no topic, health says watch not configured",
                  g.get("watch") == "watch not configured", json.dumps(g))

        # A failed renewal is tried again soon, not a full interval (here one hour) later.
        folder = tmp / "gmail-renew-retry"
        folder.mkdir()
        fake = FakeGmail()
        fake.fail_watch = 1
        gmail.call_gws = fake.call
        async with relay(folder, lois_url, extra_env=env, tables={"gmail": {"watch_renew_seconds": 3600}}) as http:
            await until(lambda: len([c for c in fake.calls if c[0] == "gmail users watch"]) >= 2)
            await asyncio.sleep(0.1)
            g = (await health(http)).json()["sources"].get("gmail", {})
        check("gmail: a failed renewal is retried soon and then stores the expiry",
              g.get("watch") == "active" and g.get("watch_expires") == WATCH_EXPIRES_ISO, json.dumps(g))
        # Google refuses "INCLUDE" with a 400: the filter value must be lower case (seen live, 2026-11-11).
        check("gmail: the watch asks with labelFilterBehavior \"include\"",
              '"labelFilterBehavior": "include"' in Path(gmail.__file__).read_text())

        # A stored expiry in the past shows as expired, not active (health read directly: no renewal runs).
        from types import SimpleNamespace

        from hook_relay.state import State
        st = State(tmp / "gmail-expired")
        st.put("gmail:watch_expires", "2020-01-01T00:00:00Z")
        settings = Settings.load({"HOOK_RELAY_CONFIG": str(tmp / "none.toml"), "HOOK_RELAY_GMAIL_TOPIC": GMAIL_TOPIC})
        g = gmail.health(SimpleNamespace(settings=settings, state=st))
        st.close()
        check("gmail: a watch past its expiry shows as expired", g.get("watch") == "expired", json.dumps(g))
    finally:
        gmail.call_gws, gmail.RETRY_DELAYS, gmail.RENEW_RETRY_SECONDS = real, real_delays, real_renew_retry

    # Interval settings that cannot work stop the start.
    for table, key, value in (("gmail", "watch_renew_seconds", '"daily"'), ("gmail", "watch_renew_seconds", "0"),
                              ("gmail", "watch_renew_seconds", "864000"), ("telegram", "poll_seconds", "-1"),
                              ("telegram", "folders", '["two"]')):
        bad = tmp / f"bad-{table}-{key}.toml"
        bad.write_text(f"[{table}]\n{key} = {value}\n")
        source = gmail if table == "gmail" else telegram
        try:
            source.configured(Settings.load({"HOOK_RELAY_CONFIG": str(bad)}))
            refused = False
        except ValueError:
            refused = True
        check(f"{table}: setting {key} = {value} is refused", refused)


ACME = -1001234567890  # a supergroup: messages have links
PAT = 555001  # a private chat: no links
OTHER = -1009999000  # in folder 5, which the settings leave out


class FakeGateway:
    """Canned answers of the Telegram gateway's get_folder, get_messages_after and get_message_link."""

    def __init__(self):
        self.calls: list[tuple[str, dict]] = []
        self.folders = {
            2: [{"id": ACME, "name": "Acme Build", "type": "group"}, {"id": PAT, "name": "Pat Client", "type": "user"}],
            5: [{"id": OTHER, "name": "Other Folder Chat", "type": "group"}],
        }
        self.messages = {ACME: [], PAT: [], OTHER: []}
        for chat in self.messages:
            for i in (1, 2, 3):
                self.say(chat, i, "Old Sender")

    def say(self, chat, mid, sender, out=False, **extra):
        self.messages[chat].append({"id": mid, "sender": sender, "sender_id": 42, "date": "2026-11-10T12:00:00+00:00",
                                    "text": TG_TEXT, **({"out": True} if out else {}), **extra})

    async def call(self, settings, tool, arguments):
        self.calls.append((tool, dict(arguments)))
        if tool == "get_folder":
            return json.dumps({"id": arguments["folder_id"], "title": "Folder", "included_chats": self.folders[arguments["folder_id"]],
                               "pinned_chats": [], "filters": {"contacts": False}})
        if tool == "get_messages_after":
            chat, after, limit = arguments["chat_id"], arguments.get("after_id"), arguments.get("limit", 50)
            msgs = self.messages[chat]
            picked = msgs[-limit:] if after is None else [m for m in msgs if m["id"] > after][:limit]
            return json.dumps({"chat_id": chat, "chat_type": "group", "has_more": False, "messages": picked})
        if tool == "get_message_link":
            if arguments["chat_id"] == ACME:
                return f"Link: https://t.me/c/1234567890/{arguments['message_id']}"
            return "Cannot export message link for this entity type (User). Message links are only available for channels and supergroups."
        raise telegram.GatewayError("unexpected tool")

    def read(self, chat) -> bool:
        return any(t != "get_folder" and a.get("chat_id") == chat for t, a in self.calls)


async def telegram_checks(tmp: Path, lois, lois_url: str):
    real = telegram.call_gateway
    folder = tmp / "telegram"
    folder.mkdir()
    lois.got.clear()
    fake = FakeGateway()
    telegram.call_gateway = fake.call
    env = {
        "TELEGRAM_GATEWAY_TOKEN": TG_TOKEN,
        "HOOK_RELAY_TELEGRAM_ROUTINE_URL": f"{lois_url}/hooks/telegram-{ROUTINE_PATH}",
        "HOOK_RELAY_TELEGRAM_ROUTINE_KEY": ROUTINE_KEY,
    }
    try:
        async with relay(folder, lois_url, extra_env=env, tables={"telegram": {"folders": [2], "poll_seconds": 0.1}}) as http:
            await until(lambda: fake.read(ACME) and fake.read(PAT))
            await asyncio.sleep(0.35)  # a few more polls
            g = (await health(http)).json()["sources"].get("telegram", {})
            check("telegram: the first poll of a chat forwards nothing", bodies(lois, "telegram") == [],
                  json.dumps(bodies(lois, "telegram")))
            check("telegram: a chat in a folder not in the settings is never read",
                  not fake.read(OTHER) and all(a.get("folder_id") != 5 for _, a in fake.calls))
            check("telegram: health shows the time of the last poll",
                  bool(g.get("last_poll")) and g.get("configured") is True, json.dumps(g))

            fake.say(ACME, 4, "Client Person")
            fake.say(ACME, 5, "Ovi Owner", out=True)
            fake.say(ACME, 6, "Client Person", action="pin_message")
            fake.say(PAT, 4, "Pat Client")
            await until(lambda: len(bodies(lois, "telegram")) >= 3)
            await asyncio.sleep(0.35)
            got = {b["event_id"]: b for b in bodies(lois, "telegram")}
            check("telegram: a new message forwards one message_received with the fields as mapped",
                  got.get(f"telegram-{ACME}-4") == {
                      "source": "telegram", "kind": "message_received", "occurred_at": "2026-11-10T12:00:00Z",
                      "project_hint": "Acme Build", "title": "Acme Build", "summary": "From Client Person",
                      "url": "https://t.me/c/1234567890/4", "actor": "Client Person",
                      "event_id": f"telegram-{ACME}-4",
                  }, json.dumps(got.get(f"telegram-{ACME}-4")))
            check("telegram: Ovi's own message forwards one ovi_replied",
                  (got.get(f"telegram-{ACME}-5") or {}).get("kind") == "ovi_replied")
            check("telegram: a chat without links forwards an empty url",
                  (got.get(f"telegram-{PAT}-4") or {}).get("url") == "" and got[f"telegram-{PAT}-4"]["kind"] == "message_received")
            check("telegram: each message forwards once, service lines not at all",
                  sorted(lois.ids()) == sorted([f"telegram-{ACME}-4", f"telegram-{ACME}-5", f"telegram-{PAT}-4"]),
                  str(lois.ids()))
        stored = b"".join(f.read_bytes() for f in (folder / "state").iterdir()).decode(errors="replace")
        forwarded = json.dumps([g["body"] for g in lois.got])
        check("telegram: no message text in the state file, the log or the forwarded event",
              all("Pangolin-4402" not in text for text in (stored, LOG.text(), forwarded)))
    finally:
        telegram.call_gateway = real


def records_checks():
    readme = (HERE / "README.md").read_text()
    run_sh = (HERE / "run.sh").read_text()
    secrets = ["HOOK_RELAY_GMAIL_SEGMENT", "HOOK_RELAY_GMAIL_TOPIC", "HOOK_RELAY_GMAIL_ROUTINE_URL",
               "HOOK_RELAY_GMAIL_ROUTINE_KEY", "HOOK_RELAY_TELEGRAM_ROUTINE_URL", "HOOK_RELAY_TELEGRAM_ROUTINE_KEY",
               "TELEGRAM_GATEWAY_TOKEN"]
    needed = secrets + ["/gmail/", "gws_path", "watch_renew_seconds", "folders", "poll_seconds", "gateway_url",
                        "message_received", "ovi_replied"]
    missing = [n for n in needed if n not in readme]
    check("README describes both sources, their settings and secret names", not missing, ", ".join(missing))
    missing = [n for n in secrets if f'{n}="$(get {n})"' not in run_sh]
    check("run.sh passes the Gmail and Telegram secrets", not missing, ", ".join(missing))
    secrets = ["HOOK_RELAY_CALENDAR_SEGMENT", "HOOK_RELAY_CALENDAR_CHANNEL_TOKEN", "HOOK_RELAY_CALENDAR_ROUTINE_URL",
               "HOOK_RELAY_CALENDAR_ROUTINE_KEY"]
    needed = secrets + ["/calendar/<segment>", "X-Goog-Channel-Token", "meeting_ended", "[calendar]", "enabled",
                        "clients", "projects", "delay_minutes", "tick_seconds", "renew_seconds"]
    missing = [n for n in needed if n not in readme]
    check("README describes the Calendar source, its settings and secret names", not missing, ", ".join(missing))
    missing = [n for n in secrets if f'{n}="$(get {n})"' not in run_sh]
    check("run.sh passes the Calendar secrets", not missing, ", ".join(missing))


# --- Calendar ---------------------------------------------------------------------------------

CAL_SEGMENT = "cseg-fixture-4e19a0b7c2"
CAL_TOKEN = "ctok-fixture-90d3f1e6a8"
CAL_DESCRIPTION = "Fixture agenda Okapi-6127"
CAL_EXPIRES = datetime(2026, 11, 19, 10, 0, tzinfo=UTC)
CAL_SETTINGS = {"enabled": True, "clients": ["acme.example", "solo@freelance.example"], "projects": ["Beacon Rebuild"],
                "delay_minutes": 5, "tick_seconds": 0.05, "renew_seconds": 3600}


def at(hhmm: str) -> datetime:
    return datetime.fromisoformat(f"2026-11-12T{hhmm}:00+00:00")


class FakeCalendar:
    """Canned gws answers over a made-up primary calendar."""

    def __init__(self):
        self.calls: list[tuple[str, dict, dict | None]] = []
        self.events: dict[str, dict] = {}
        self.channels = 0
        self.fail_next: dict[str, int] = {}  # command -> failures left

    def add(self, eid, start, end, attendees=(), title="Weekly call", status="confirmed", all_day=False):
        when_ = ({"start": {"date": "2026-11-12"}, "end": {"date": "2026-11-13"}} if all_day else
                 {"start": {"dateTime": f"2026-11-12T{start}:00+02:00"}, "end": {"dateTime": f"2026-11-12T{end}:00+02:00"}})
        self.events[eid] = {
            "id": eid, "status": status, "summary": title, "description": CAL_DESCRIPTION,
            "htmlLink": f"https://www.google.com/calendar/event?eid={eid}",
            "organizer": {"email": "ovi@owner.example", "displayName": "Ovi Owner", "self": True},
            "attendees": [{"email": "ovi@owner.example", "self": True}] + [{"email": a} for a in attendees],
            "location": "Fixture room Tapir-5521", **when_,
        }

    def move(self, eid, start, end):
        self.events[eid]["start"] = {"dateTime": f"2026-11-12T{start}:00+02:00"}
        self.events[eid]["end"] = {"dateTime": f"2026-11-12T{end}:00+02:00"}

    def calls_of(self, command) -> list:
        return [c for c in self.calls if c[0] == command]

    async def call(self, settings, args, params, body=None):
        command = " ".join(args)
        self.calls.append((command, params, body))
        if self.fail_next.get(command, 0) > 0:
            self.fail_next[command] -= 1
            raise calendar.GwsError("503")
        if command == "calendar events list":
            lo, hi = datetime.fromisoformat(params["timeMin"]), datetime.fromisoformat(params["timeMax"])
            items = []
            for e in self.events.values():
                start, end = e["start"].get("dateTime"), e["end"].get("dateTime")
                if start is None or (datetime.fromisoformat(end) > lo and datetime.fromisoformat(start) < hi):
                    items.append(json.loads(json.dumps(e)))
            return {"kind": "calendar#events", "items": items}
        if command == "calendar events get":
            if params["eventId"] in self.events:
                return json.loads(json.dumps(self.events[params["eventId"]]))
            raise calendar.GwsError("404")
        if command == "calendar events watch":
            self.channels += 1
            return {"kind": "api#channel", "id": body["id"], "resourceId": f"res-{self.channels}",
                    "expiration": str(int(CAL_EXPIRES.timestamp() * 1000))}
        if command == "calendar channels stop":
            return {}
        raise calendar.GwsError("unexpected call")


class Clock:
    def __init__(self, t: datetime):
        self.t = t

    def __call__(self) -> datetime:
        return self.t


def cal_env(lois_url: str) -> dict:
    return {
        "HOOK_RELAY_CALENDAR_SEGMENT": CAL_SEGMENT, "HOOK_RELAY_CALENDAR_CHANNEL_TOKEN": CAL_TOKEN,
        "HOOK_RELAY_CALENDAR_ROUTINE_URL": f"{lois_url}/hooks/calendar-{ROUTINE_PATH}",
        "HOOK_RELAY_CALENDAR_ROUTINE_KEY": ROUTINE_KEY,
    }


def cal_ids(lois) -> list[str]:
    return [b["event_id"] for b in bodies(lois, "calendar")]


async def calendar_checks(tmp: Path, lois, lois_url: str):
    real_call, real_now, real_retry = calendar.call_google, calendar.now, calendar.RETRY_SECONDS
    clock = Clock(at("08:00"))  # times below are UTC; the fake's events are written at +02:00
    calendar.now = clock
    calendar.RETRY_SECONDS = 0.2
    try:
        await calendar_main_checks(tmp, lois, lois_url, clock)
        await calendar_restart_checks(tmp, lois, lois_url, clock)
        await calendar_switch_checks(tmp, lois, lois_url, clock)
    finally:
        calendar.call_google, calendar.now, calendar.RETRY_SECONDS = real_call, real_now, real_retry


async def calendar_main_checks(tmp: Path, lois, lois_url: str, clock: Clock):
    folder = tmp / "calendar"
    folder.mkdir()
    lois.got.clear()
    fake = FakeCalendar()
    calendar.call_google = fake.call
    fake.add("e1", "10:30", "11:00", ["pat@acme.example"])  # client attendee by domain: ends 09:00 UTC
    fake.add("e2", "10:30", "11:15", ["x@unrelated.example"], title="Kickoff: Beacon Rebuild")  # project in title
    fake.add("e3", "10:30", "11:00", ["x@unrelated.example"])  # neither
    fake.add("e4", "", "", ["pat@acme.example"], all_day=True)  # all-day
    fake.add("e5", "10:30", "11:00", ["pat@acme.example"], status="cancelled")  # cancelled
    fake.add("e6", "11:00", "11:30", ["solo@freelance.example"])  # client person; moved one hour later
    fake.add("e7", "11:00", "11:30", ["pat@acme.example"])  # cancelled before its end
    fake.add("e8", "13:00", "13:30", ["pat@acme.example"])  # moved later with no notification
    async with relay(folder, lois_url, extra_env=cal_env(lois_url), tables={"calendar": CAL_SETTINGS}) as http:
        await until(lambda: fake.calls_of("calendar events watch") and fake.calls_of("calendar events list"))
        await asyncio.sleep(0.1)
        g = (await health(http)).json()["sources"].get("calendar", {})
        check("calendar: health shows the channel expiry and the upcoming client meetings",
              g.get("watch_expires") == "2026-11-19T10:00:00Z" and g.get("upcoming") == 5 and g.get("configured") is True,
              json.dumps(g))
        watch = fake.calls_of("calendar events watch")[0][2]
        check("calendar: the channel points at the public route with the token",
              watch["address"] == f"https://relay.example.test/hooks/calendar/{CAL_SEGMENT}" and watch["token"] == CAL_TOKEN,
              json.dumps(watch))

        # The state file holds only id, title, end and link per meeting.
        from hook_relay.state import State
        st = State(folder / "state")
        records = [json.loads(v) for v in st.items("calendar:meeting:").values()]
        st.close()
        raw = b"".join(f.read_bytes() for f in (folder / "state").iterdir()).decode(errors="replace")
        check("calendar: the state holds only id, title, end and link per meeting",
              len(records) == 5 and all(set(r) == {"id", "title", "end", "link"} for r in records)
              and not any(x in raw for x in ("pat@acme.example", "Okapi-6127", "Tapir-5521", "Ovi Owner")),
              json.dumps(records))

        clock.t = at("09:04")
        await asyncio.sleep(0.3)
        check("calendar: nothing fires before the end plus the delay", cal_ids(lois) == [], str(cal_ids(lois)))
        clock.t = at("09:05")
        await until(lambda: "calendar-e1-2026-11-12T09:00:00Z" in cal_ids(lois))
        got = {b["event_id"]: b for b in bodies(lois, "calendar")}
        check("calendar: a meeting with a client attendee forwards one meeting_ended with the nine fields as mapped",
              got.get("calendar-e1-2026-11-12T09:00:00Z") == {
                  "source": "calendar", "kind": "meeting_ended", "occurred_at": "2026-11-12T09:00:00Z",
                  "project_hint": "acme.example", "title": "Weekly call", "summary": "Ended 09:00 UTC, 2 attendees",
                  "url": "https://www.google.com/calendar/event?eid=e1", "actor": "Ovi Owner",
                  "event_id": "calendar-e1-2026-11-12T09:00:00Z",
              }, json.dumps(got.get("calendar-e1-2026-11-12T09:00:00Z")))

        # e6 moves one hour later and e7 is cancelled; a notification tells the relay.
        fake.move("e6", "12:00", "12:30")
        fake.events["e7"]["status"] = "cancelled"
        lists = len(fake.calls_of("calendar events list"))
        r = await http.post(f"/calendar/{CAL_SEGMENT}", headers={"X-Goog-Channel-Token": CAL_TOKEN,
                                                                "X-Goog-Resource-State": "exists"})
        check("calendar: a notification answers 200", r.status_code == 200, str(r.status_code))
        await until(lambda: len(fake.calls_of("calendar events list")) > lists)
        await asyncio.sleep(0.1)

        # Wrong segment or token: 404 or 401, and nothing is read.
        lists = len(fake.calls_of("calendar events list"))
        r1 = await http.post("/calendar/not-the-segment", headers={"X-Goog-Channel-Token": CAL_TOKEN})
        r2 = await http.post(f"/calendar/{CAL_SEGMENT}", headers={"X-Goog-Channel-Token": "wrong"})
        r3 = await http.post(f"/calendar/{CAL_SEGMENT}")
        await asyncio.sleep(0.2)
        check("calendar: a wrong segment answers 404, a wrong or missing token 401, and nothing changes",
              (r1.status_code, r2.status_code, r3.status_code) == (404, 401, 401)
              and len(fake.calls_of("calendar events list")) == lists,
              f"{r1.status_code} {r2.status_code} {r3.status_code}")

        clock.t = at("09:20")
        await until(lambda: "calendar-e2-2026-11-12T09:15:00Z" in cal_ids(lois))
        b2 = got = {b["event_id"]: b for b in bodies(lois, "calendar")}.get("calendar-e2-2026-11-12T09:15:00Z", {})
        check("calendar: a meeting with a project name in its title forwards one too",
              b2.get("project_hint") == "Beacon Rebuild" and b2.get("kind") == "meeting_ended", json.dumps(b2))

        clock.t = at("09:40")  # past e6's old end and e7's end
        await asyncio.sleep(0.3)
        check("calendar: a moved meeting does not fire at its old end; a cancelled one does not fire",
              not any(i.startswith(("calendar-e6-", "calendar-e7-")) for i in cal_ids(lois)), str(cal_ids(lois)))
        clock.t = at("10:35")
        await until(lambda: "calendar-e6-2026-11-12T10:30:00Z" in cal_ids(lois))

        # e8 moves later with no notification: the timer reads it again at its old end and waits.
        fake.move("e8", "14:00", "14:30")
        clock.t = at("11:40")
        await until(lambda: log_has("meeting moved source=calendar", "calendar-e8-"))
        await asyncio.sleep(0.2)
        check("calendar: a move no notification told is seen when the meeting is read again",
              not any(i.startswith("calendar-e8-") for i in cal_ids(lois)))
        clock.t = at("12:35")
        await until(lambda: "calendar-e8-2026-11-12T12:30:00Z" in cal_ids(lois))
        await asyncio.sleep(0.3)
        ids = cal_ids(lois)
        check("calendar: each moved meeting fires once, at its new end",
              ids.count("calendar-e6-2026-11-12T10:30:00Z") == 1 and ids.count("calendar-e8-2026-11-12T12:30:00Z") == 1,
              str(ids))
        check("calendar: a meeting with neither, an all-day event and a cancelled meeting forward nothing",
              not any(i.startswith(("calendar-e3-", "calendar-e4-", "calendar-e5-", "calendar-e7-")) for i in ids)
              and len(ids) == 4, str(ids))
        forwarded = json.dumps(bodies(lois, "calendar"))
        check("calendar: no description, location or attendee address in the forwarded events",
              not any(x in forwarded for x in ("Okapi-6127", "Tapir-5521", "pat@acme.example")))


async def calendar_restart_checks(tmp: Path, lois, lois_url: str, clock: Clock):
    folder = tmp / "calendar-restart"
    folder.mkdir()
    lois.got.clear()
    fake = FakeCalendar()
    calendar.call_google = fake.call
    fake.add("r1", "16:30", "17:00", ["pat@acme.example"])  # ends 15:00 UTC
    clock.t = at("14:00")
    args = dict(extra_env=cal_env(lois_url), tables={"calendar": CAL_SETTINGS})
    async with relay(folder, lois_url, **args) as http:
        await until(lambda: fake.calls_of("calendar events list"))
        await asyncio.sleep(0.1)
    clock.t = at("15:30")  # the relay was down across the end
    async with relay(folder, lois_url, **args) as http:
        await until(lambda: "calendar-r1-2026-11-12T15:00:00Z" in cal_ids(lois))
        await asyncio.sleep(0.2)
    async with relay(folder, lois_url, **args) as http:
        await asyncio.sleep(0.3)
        g = (await health(http)).json()["sources"]["calendar"]
    check("calendar: after a restart across a meeting's end it fires once, not twice",
          cal_ids(lois) == ["calendar-r1-2026-11-12T15:00:00Z"] and g.get("upcoming") == 0, str(cal_ids(lois)))

    # Moved earlier while the relay was down, and already ended at the restart: the list no
    # longer has it (it ends before now), so it is read again, and fires once at its new end.
    folder = tmp / "calendar-moved-earlier"
    folder.mkdir()
    lois.got.clear()
    fake.events.clear()
    fake.add("r2", "18:30", "19:00", ["pat@acme.example"])  # ends 17:00 UTC
    clock.t = at("14:00")
    lists = len(fake.calls_of("calendar events list"))
    async with relay(folder, lois_url, **args):
        await until(lambda: len(fake.calls_of("calendar events list")) > lists)
        await asyncio.sleep(0.1)
    from hook_relay.state import State
    st = State(folder / "state")
    stored_first = list(st.items("calendar:meeting:"))
    st.close()
    check("calendar: (setup) the meeting is stored before the restart", stored_first == ["calendar:meeting:r2"], str(stored_first))
    fake.move("r2", "16:30", "17:00")  # now ends 15:00 UTC
    fake.fail_next["calendar events get"] = 1  # the first read again fails: the sync must be retried
    clock.t = at("16:00")
    async with relay(folder, lois_url, **args):
        await until(lambda: "calendar-r2-2026-11-12T15:00:00Z" in cal_ids(lois))
        await asyncio.sleep(0.2)
    check("calendar: a meeting moved earlier while the relay was down fires once at its new end",
          cal_ids(lois) == ["calendar-r2-2026-11-12T15:00:00Z"], str(cal_ids(lois)))
    check("calendar: a failed read again keeps the sync due and the retry reads it",
          log_has("meeting not read source=calendar event_id=r2"), "no failed read logged")


async def calendar_switch_checks(tmp: Path, lois, lois_url: str, clock: Clock):
    # Switched off: nothing is called at all.
    folder = tmp / "calendar-off"
    folder.mkdir()
    fake = FakeCalendar()
    calendar.call_google = fake.call
    fake.add("o1", "10:30", "11:00", ["pat@acme.example"])
    async with relay(folder, lois_url, extra_env=cal_env(lois_url), tables={"calendar": CAL_SETTINGS | {"enabled": False}}) as http:
        await asyncio.sleep(0.3)
        r = await http.post(f"/calendar/{CAL_SEGMENT}", headers={"X-Goog-Channel-Token": CAL_TOKEN})
        await asyncio.sleep(0.1)
        g = (await health(http)).json()["sources"]["calendar"]
    check("calendar: switched off, nothing is called and health says so",
          fake.calls == [] and r.status_code == 404 and g.get("watch") == "not switched on" and g.get("configured") is False,
          f"{len(fake.calls)} calls, {r.status_code}, {json.dumps(g)}")

    # The renewal opens a new channel and stops the old one.
    folder = tmp / "calendar-renew"
    folder.mkdir()
    fake = FakeCalendar()
    calendar.call_google = fake.call
    async with relay(folder, lois_url, extra_env=cal_env(lois_url), tables={"calendar": CAL_SETTINGS | {"renew_seconds": 0.3}}):
        await until(lambda: fake.calls_of("calendar channels stop"))
    watches, stops = fake.calls_of("calendar events watch"), fake.calls_of("calendar channels stop")
    check("calendar: each renewal opens a new channel and stops the previous one",
          len(watches) >= 2 and stops[0][2] == {"id": watches[0][2]["id"], "resourceId": "res-1"}, str(stops[:1]))

    # A failed sync is tried again without a new notification; a failed renewal soon, not a day later.
    folder = tmp / "calendar-retry"
    folder.mkdir()
    fake = FakeCalendar()
    calendar.call_google = fake.call
    fake.add("t1", "18:30", "19:00", ["pat@acme.example"])
    fake.fail_next = {"calendar events list": 1, "calendar events watch": 1}
    clock.t = at("14:00")
    async with relay(folder, lois_url, extra_env=cal_env(lois_url), tables={"calendar": CAL_SETTINGS}) as http:
        await until(lambda: len(fake.calls_of("calendar events list")) >= 2 and len(fake.calls_of("calendar events watch")) >= 2)
        await asyncio.sleep(0.1)
        g = (await health(http)).json()["sources"]["calendar"]
    check("calendar: a failed sync is retried without a notification",
          log_has("sync failed source=calendar") and g.get("upcoming") == 1, json.dumps(g))
    check("calendar: a failed renewal is retried soon and then stores the expiry",
          g.get("watch") == "active" and g.get("watch_expires") == "2026-11-19T10:00:00Z", json.dumps(g))

    # A bad setting stops create_app itself, not only the service's entry point.
    bad = tmp / "bad-calendar-app.toml"
    bad.write_text("[calendar]\ntick_seconds = 0\n")
    try:
        create_app(Settings.load({"HOOK_RELAY_CONFIG": str(bad)}))
        refused = False
    except ValueError:
        refused = True
    check("calendar: create_app refuses a bad Calendar setting", refused)

    # Settings that cannot work stop the start.
    for key, value in (("enabled", '"yes"'), ("clients", "[1]"), ("delay_minutes", "-1"), ("tick_seconds", "0"),
                       ("renew_seconds", "864000")):
        bad = tmp / f"bad-calendar-{key}.toml"
        bad.write_text(f"[calendar]\n{key} = {value}\n")
        try:
            calendar.configured(Settings.load({"HOOK_RELAY_CONFIG": str(bad)}))
            refused = False
        except ValueError:
            refused = True
        check(f"calendar: setting {key} = {value} is refused", refused)


# --- Signed sources (GitHub, Vercel, Stripe) --------------------------------------------------
# Synthetic payloads shaped after each source's documented payload, signed with made-up keys.

GITHUB_SECRET = "gh-fixture-0b7d3e91aa"
VERCEL_SECRET = "vc-fixture-4c2a9e10f3"
VERCEL_SECRET_2 = "vc2-fixture-8e61d0b2c7"
STRIPE_SECRET = "whsec_fixture_71c9a4e2d0"
REPO = "Example-Org/Site-One"  # listed in lower case: the match ignores case
OTHER_REPO = "example-org/not-listed"
PROJECT = "prj_FixtureSiteOne0001"
PR_TITLE = "Fixture pull request Ibex-3318"
CUSTOMER = "Fixture Customer Ibis-6042"
INVOICE_NUMBER = "FIX-4471-0001"
MISSING = object()


def github_sign(body: bytes, secret=GITHUB_SECRET) -> str:
    return "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def vercel_sign(body: bytes, secret=VERCEL_SECRET) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha1).hexdigest()


def stripe_sign(body: bytes, secret=STRIPE_SECRET, at=None) -> str:
    t = str(int(time.time() if at is None else at))
    return f"t={t},v1=" + hmac.new(secret.encode(), t.encode() + b"." + body, hashlib.sha256).hexdigest()


def pr_payload(action="closed", merged=True, base="main", default="main", repo=REPO, number=7) -> dict:
    return {
        "action": action, "number": number,
        "pull_request": {
            "number": number, "title": PR_TITLE, "html_url": f"https://github.com/{repo}/pull/{number}",
            "state": "closed", "merged": merged, "merged_at": "2026-11-10T12:00:00Z" if merged else None,
            "base": {"ref": base}, "head": {"ref": "feature/fixture"}, "body": PAYLOAD_TEXT,
        },
        "repository": {"full_name": repo, "default_branch": default},
        "sender": {"login": "fixture-user"},
    }


def other_payload(kind: str) -> dict:
    repo = {"full_name": REPO, "default_branch": "main"}
    sender = {"login": "fixture-user"}
    issue = {"number": 3, "title": PR_TITLE, "html_url": f"https://github.com/{REPO}/issues/3", "body": PAYLOAD_TEXT}
    return {
        "issues-opened": {"action": "opened", "issue": issue, "repository": repo, "sender": sender},
        "issues-closed": {"action": "closed", "issue": issue, "repository": repo, "sender": sender},
        "push": {"ref": "refs/heads/main", "commits": [{"message": PAYLOAD_TEXT}], "repository": repo, "sender": sender},
        "issue_comment": {"action": "created", "issue": issue, "comment": {"body": PAYLOAD_TEXT},
                          "repository": repo, "sender": sender},
    }[kind]


def vercel_payload(kind="deployment.succeeded", target="production", project=PROJECT, deployment="dpl_fixture1") -> dict:
    return {
        "id": f"evt_{deployment}_{kind}", "type": kind, "createdAt": 1762776000000, "region": "iad1",
        "payload": {
            "team": {"id": "team_fixture"}, "user": {"id": "user_fixture"},
            "deployment": {"id": deployment, "name": "fixture-site-one", "url": f"fixture-site-one-{deployment}.vercel.app",
                           "meta": {"githubCommitMessage": PAYLOAD_TEXT}},
            "links": {"deployment": f"https://vercel.com/fixture-team/fixture-site-one/{deployment}",
                      "project": "https://vercel.com/fixture-team/fixture-site-one"},
            "target": target, "project": {"id": project}, "plan": "pro", "regions": ["iad1"],
        },
    }


def stripe_payload(kind: str, event_id: str) -> dict:
    return {
        "id": event_id, "object": "event", "type": kind, "created": 1762776000, "livemode": False,
        "data": {"object": {
            "id": "in_fixture", "object": "invoice", "customer": "cus_fixture", "customer_name": CUSTOMER,
            "number": INVOICE_NUMBER, "amount_due": 125000, "amount_paid": 125000 if kind == "invoice.paid" else 0,
            "currency": "usd", "hosted_invoice_url": "https://invoice.stripe.com/i/fixture", "description": PAYLOAD_TEXT,
        }},
    }


async def post_signed(http, path: str, payload: dict, sign, header: str, signature=None, extra=None):
    """POST the payload as raw JSON. signature: None signs it right, MISSING leaves the header out."""
    body = json.dumps(payload).encode()
    headers = {"content-type": "application/json"} | (extra or {})
    if signature is not MISSING:
        headers[header] = sign(body) if signature is None else signature
    return await http.post(path, content=body, headers=headers)


async def post_github(http, kind, payload, delivery, signature=None):
    extra = {"X-GitHub-Event": kind, "X-GitHub-Delivery": delivery}
    return await post_signed(http, "/github", payload, github_sign, "X-Hub-Signature-256", signature, extra)


async def post_vercel(http, payload, signature=None, secret=VERCEL_SECRET):
    return await post_signed(http, "/vercel", payload, lambda b: vercel_sign(b, secret), "x-vercel-signature", signature)


async def post_stripe(http, payload, signature=None, at=None):
    return await post_signed(http, "/stripe", payload, lambda b: stripe_sign(b, at=at), "Stripe-Signature", signature)


@contextlib.asynccontextmanager
async def signed_relay(folder: Path, lois_url: str, **secrets):
    """The relay with the three signed sources' routines, lists and the secrets given."""
    folder.mkdir()
    (folder / "hook-relay.toml").write_text(
        "[relay]\n"
        f"state_dir = {json.dumps(str(folder / 'state'))}\n"
        "forward_gap_seconds = 0.01\nretry_first_delay_seconds = 0.05\nretry_max_delay_seconds = 0.2\n"
        "[github]\nrepositories = [\"example-org/site-one\", \"example-org/site-two\"]\n"
        f"[vercel]\nprojects = [{json.dumps(PROJECT)}, \"prj_FixtureSiteTwo0002\"]\n"
    )
    env = {"HOOK_RELAY_CONFIG": str(folder / "hook-relay.toml"), "HOOK_RELAY_HEALTH_TOKEN": HEALTH_TOKEN}
    for routine in ("GITHUB", "VERCEL", "STRIPE"):
        env[f"HOOK_RELAY_{routine}_ROUTINE_URL"] = f"{lois_url}/hooks/{routine.lower()}-{ROUTINE_PATH}"
        env[f"HOOK_RELAY_{routine}_ROUTINE_KEY"] = ROUTINE_KEY
    env |= {f"HOOK_RELAY_{k.upper()}": v for k, v in secrets.items()}
    async with serve(create_app(Settings.load(env))) as url:
        async with httpx.AsyncClient(base_url=url) as http:
            yield http


async def signed_source_checks(tmp: Path, lois: FakeLois, lois_url: str):
    lois.got.clear()

    def count(event_id):
        return lois.ids().count(event_id)

    def forwarded(event_id):
        return next((g for g in lois.got if g["body"].get("event_id") == event_id), None)

    async def settle():
        await asyncio.sleep(0.2)

    all_keys = {"github_secret": GITHUB_SECRET, "vercel_secret": VERCEL_SECRET,
                "vercel_secret_2": VERCEL_SECRET_2, "stripe_secret": STRIPE_SECRET}
    async with signed_relay(tmp / "signed", lois_url, **all_keys) as http:
        h = (await health(http)).json()["sources"]
        check("health lists the three signed sources as configured",
              all(h.get(n, {}).get("configured") is True for n in ("github", "vercel", "stripe"))
              and [h[n]["routine"] for n in ("github", "vercel", "stripe")] == ["GITHUB", "VERCEL", "STRIPE"], json.dumps(h))

        # GitHub
        r = await post_github(http, "pull_request", pr_payload(), "d-merged")
        merge_id = "github-example-org/site-one#7-merged"
        await until(lambda: count(merge_id) == 1)
        await settle()
        got = forwarded(merge_id) or {}
        body = got.get("body", {})
        check("github: merge into the default branch of a listed repository forwards once",
              r.status_code == 200 and r.json() == {"status": "queued"} and count(merge_id) == 1,
              f"{r.status_code} {r.text} count={count(merge_id)}")
        check("github: forward has the contract fields and values",
              sorted(body) == sorted(FIELDS) and body.get("source") == "github" and body.get("kind") == "pull_request_merged"
              and body.get("project_hint") == REPO and body.get("title") == PR_TITLE
              and body.get("url") == f"https://github.com/{REPO}/pull/7" and body.get("actor") == "fixture-user"
              and body.get("occurred_at") == "2026-11-10T12:00:00Z" and got.get("auth") == f"Bearer {ROUTINE_KEY}",
              json.dumps(body))
        check("github: forward carries no payload text", PAYLOAD_TEXT not in json.dumps(body))
        r = await post_github(http, "pull_request", pr_payload(), "d-merged-new-header")
        await settle()
        check("github: the same merge under a new delivery id (second webhook, replay) forwards once",
              r.json() == {"status": "dropped", "reason": "duplicate"} and count(merge_id) == 1,
              f"{r.text} count={count(merge_id)}")

        cases = [
            ("merged into another branch", "pull_request", pr_payload(base="integration/issue-19"), "d-other-branch"),
            ("closed, unmerged", "pull_request", pr_payload(merged=False), "d-unmerged"),
            ("opened pull request", "pull_request", pr_payload(action="opened", merged=False), "d-opened"),
            ("issue opened", "issues", other_payload("issues-opened"), "d-issue-opened"),
            ("issue closed", "issues", other_payload("issues-closed"), "d-issue-closed"),
            ("push", "push", other_payload("push"), "d-push"),
            ("issue comment", "issue_comment", other_payload("issue_comment"), "d-comment"),
            ("merge on an unlisted repository", "pull_request", pr_payload(repo=OTHER_REPO), "d-unlisted"),
            ("ping", "ping", {"zen": "Fixture zen", "hook_id": 1}, "d-ping"),
        ]
        for label, kind, payload, delivery in cases:
            before = lois.attempts
            r = await post_github(http, kind, payload, delivery)
            await settle()
            check(f"github: {label} answers 200 and forwards nothing",
                  r.status_code == 200 and r.json().get("status") == "dropped" and lois.attempts == before,
                  f"{r.status_code} {r.text}")
        check("github: a filtered delivery is logged as dropped with the reason",
              log_has("dropped source=github", "event_id=github-delivery-d-other-branch", "reason=merged into a branch"))

        # Vercel
        r = await post_vercel(http, vercel_payload())
        eid = "vercel-dpl_fixture1-deployment.succeeded"
        await until(lambda: count(eid) == 1)
        await settle()
        body = (forwarded(eid) or {}).get("body", {})
        check("vercel: production deployment.succeeded of a listed project forwards once",
              r.json() == {"status": "queued"} and count(eid) == 1, f"{r.text} count={count(eid)}")
        check("vercel: forward has the contract fields and values",
              sorted(body) == sorted(FIELDS) and body.get("source") == "vercel" and body.get("kind") == "deployment_succeeded"
              and body.get("project_hint") == "fixture-site-one"
              and body.get("url") == "https://vercel.com/fixture-team/fixture-site-one/dpl_fixture1"
              and body.get("occurred_at") == "2025-11-10T12:00:00Z" and PAYLOAD_TEXT not in json.dumps(body),
              json.dumps(body))
        before = lois.attempts
        r = await post_vercel(http, vercel_payload(target=None, deployment="dpl_preview"))
        await settle()
        check("vercel: the same with target null (a preview) forwards nothing",
              r.status_code == 200 and r.json().get("status") == "dropped" and lois.attempts == before, r.text)
        r = await post_vercel(http, vercel_payload(kind="deployment.error", deployment="dpl_fixture2"))
        eid = "vercel-dpl_fixture2-deployment.error"
        await until(lambda: count(eid) == 1)
        await settle()
        body = (forwarded(eid) or {}).get("body", {})
        check("vercel: production deployment.error forwards one deployment_error",
              count(eid) == 1 and body.get("kind") == "deployment_error", f"count={count(eid)} {json.dumps(body)}")
        before = lois.attempts
        r = await post_vercel(http, vercel_payload(project="prj_NotListed0000", deployment="dpl_unlisted"))
        await settle()
        check("vercel: an unlisted project forwards nothing",
              r.status_code == 200 and r.json().get("status") == "dropped" and lois.attempts == before, r.text)
        before = lois.attempts
        r = await post_vercel(http, vercel_payload(kind="deployment.created", deployment="dpl_created"))
        await settle()
        check("vercel: other events (deployment.created) forward nothing",
              r.status_code == 200 and r.json().get("status") == "dropped" and lois.attempts == before, r.text)
        r = await post_vercel(http, vercel_payload(deployment="dpl_team2"), secret=VERCEL_SECRET_2)
        eid = "vercel-dpl_team2-deployment.succeeded"
        await until(lambda: count(eid) == 1)
        check("vercel: a delivery signed with the second key is verified and forwarded",
              r.status_code == 200 and r.json() == {"status": "queued"} and count(eid) == 1, f"{r.status_code} {r.text}")

        # Stripe
        for i, kind in enumerate(("invoice.paid", "invoice.sent", "invoice.payment_failed")):
            r = await post_stripe(http, stripe_payload(kind, f"evt_fixture_{i}"))
            eid = f"stripe-evt_fixture_{i}"
            await until(lambda: count(eid) == 1)
            await settle()
            body = (forwarded(eid) or {}).get("body", {})
            check(f"stripe: {kind} forwards once, kind unchanged",
                  r.json() == {"status": "queued"} and count(eid) == 1 and body.get("kind") == kind,
                  f"{r.text} count={count(eid)}")
        body = (forwarded("stripe-evt_fixture_0") or {}).get("body", {})
        check("stripe: forward has the contract fields and values",
              sorted(body) == sorted(FIELDS) and body.get("source") == "stripe" and body.get("project_hint") == CUSTOMER
              and body.get("title") == INVOICE_NUMBER and body.get("summary") == "1,250.00 USD"
              and body.get("url") == "https://invoice.stripe.com/i/fixture"
              and body.get("occurred_at") == "2025-11-10T12:00:00Z" and PAYLOAD_TEXT not in json.dumps(body),
              json.dumps(body))
        amounts = [stripe_source.amount(500, "ugx"), stripe_source.amount(500, "jpy"), stripe_source.amount(12345, "kwd")]
        check("stripe: amounts follow Stripe's minor units (UGX in hundredths, JPY whole, KWD thousandths)",
              amounts == ["5.00 UGX", "500 JPY", "12.345 KWD"], str(amounts))
        before = lois.attempts
        r = await post_stripe(http, stripe_payload("customer.updated", "evt_fixture_cust"))
        await settle()
        check("stripe: customer.updated forwards nothing",
              r.status_code == 200 and r.json().get("status") == "dropped" and lois.attempts == before, r.text)

        # Wrong and missing signatures, on each route.
        before = lois.attempts
        bad = [
            ("github", "wrong", lambda: post_github(http, "pull_request", pr_payload(), "d-badsig", signature=github_sign(b"x"))),
            ("github", "missing", lambda: post_github(http, "pull_request", pr_payload(), "d-nosig", signature=MISSING)),
            ("github", "signed with another key",
             lambda: post_github(http, "pull_request", pr_payload(), "d-otherkey", signature=github_sign(
                 json.dumps(pr_payload()).encode(), "not-the-secret"))),
            ("vercel", "wrong", lambda: post_vercel(http, vercel_payload(deployment="dpl_bad"), signature=vercel_sign(b"x"))),
            ("vercel", "missing", lambda: post_vercel(http, vercel_payload(deployment="dpl_none"), signature=MISSING)),
            ("stripe", "wrong", lambda: post_stripe(http, stripe_payload("invoice.paid", "evt_bad"), signature=stripe_sign(b"x"))),
            ("stripe", "missing", lambda: post_stripe(http, stripe_payload("invoice.paid", "evt_none"), signature=MISSING)),
        ]
        for source, label, send in bad:
            r = await send()
            check(f"{source}: {label} signature answers 401", r.status_code == 401, str(r.status_code))
        r = await post_stripe(http, stripe_payload("invoice.paid", "evt_old"), at=time.time() - 600)
        check("stripe: a signature older than the tolerance answers 401", r.status_code == 401, str(r.status_code))
        r = await post_stripe(http, stripe_payload("invoice.paid", "evt_recent"), at=time.time() - 120)
        eid = "stripe-evt_recent"
        await until(lambda: count(eid) == 1)
        check("stripe: a signature within the tolerance is accepted", r.status_code == 200 and count(eid) == 1, r.text)
        await settle()
        check("refused signatures forward nothing", lois.attempts == before + 1, f"{lois.attempts - before} sent")
        check("refused signatures are logged as dropped",
              all(log_has(f"dropped source={s}", f"reason={why}") for s, why in (
                  ("github", "wrong signature"), ("github", "missing signature"), ("vercel", "wrong signature"),
                  ("vercel", "missing signature"), ("stripe", "wrong signature"), ("stripe", "missing signature"),
                  ("stripe", "signature too old"))))

        # Redeliveries with the same id, per source.
        redeliveries = [
            ("github", "github-example-org/site-one#7-merged", lambda: post_github(http, "pull_request", pr_payload(), "d-merged")),
            ("vercel", "vercel-dpl_fixture1-deployment.succeeded", lambda: post_vercel(http, vercel_payload())),
            ("stripe", "stripe-evt_fixture_0", lambda: post_stripe(http, stripe_payload("invoice.paid", "evt_fixture_0"))),
        ]
        for source, eid, send in redeliveries:
            r = await send()
            await settle()
            check(f"{source}: a redelivery with the same id forwards once",
                  r.status_code == 200 and r.json() == {"status": "dropped", "reason": "duplicate"} and count(eid) == 1,
                  f"{r.text} count={count(eid)}")

    # Only the first Vercel key set; then none.
    async with signed_relay(tmp / "vercel-one-key", lois_url, vercel_secret=VERCEL_SECRET) as http:
        r = await post_vercel(http, vercel_payload(deployment="dpl_onekey"))
        eid = "vercel-dpl_onekey-deployment.succeeded"
        await until(lambda: count(eid) == 1)
        check("vercel: with only the first key set, a delivery signed with it is verified",
              r.status_code == 200 and count(eid) == 1, f"{r.status_code} {r.text}")
        r = await post_vercel(http, vercel_payload(deployment="dpl_onekey2"), secret=VERCEL_SECRET_2)
        check("vercel: with only the first key set, one signed with the second answers 401", r.status_code == 401)
    async with signed_relay(tmp / "no-keys", lois_url) as http:
        before = lois.attempts
        results_401 = [
            (await post_github(http, "pull_request", pr_payload(), "d-nokey")).status_code,
            (await post_vercel(http, vercel_payload(deployment="dpl_nokey"))).status_code,
            (await post_stripe(http, stripe_payload("invoice.paid", "evt_nokey"))).status_code,
        ]
        await settle()
        h = (await health(http)).json()["sources"]
        check("without their secrets the three routes answer 401 and forward nothing",
              results_401 == [401, 401, 401] and lois.attempts == before, str(results_401))
        check("without their secrets health shows the three as not configured",
              all(h[n]["configured"] is False for n in ("github", "vercel", "stripe")), json.dumps(h))

    # A repository list that is not a list stops the start.
    bad = tmp / "bad-list.toml"
    bad.write_text('[github]\nrepositories = "example-org/site-one"\n')
    try:
        create_app(Settings.load({"HOOK_RELAY_CONFIG": str(bad)}))
        refused = False
    except ValueError:
        refused = True
    check("setting [github] repositories that is not a list is refused", refused)

    # The log holds no signed source's secret, title, invoice number or customer.
    text = LOG.text()
    leaks = [v for v in (GITHUB_SECRET, VERCEL_SECRET, VERCEL_SECRET_2, STRIPE_SECRET, PR_TITLE, CUSTOMER, INVOICE_NUMBER)
             if v in text]
    check("log holds no signed source's secret or text", not leaks, ", ".join(leaks))

    readme = (HERE / "README.md").read_text()
    needed = ["POST /github", "POST /vercel", "POST /stripe", "HOOK_RELAY_GITHUB_SECRET", "HOOK_RELAY_VERCEL_SECRET",
              "HOOK_RELAY_VERCEL_SECRET_2", "HOOK_RELAY_STRIPE_SECRET", "HOOK_RELAY_GITHUB_ROUTINE_URL",
              "HOOK_RELAY_VERCEL_ROUTINE_URL", "HOOK_RELAY_STRIPE_ROUTINE_URL", "[github] repositories", "[vercel] projects"]
    missing = [n for n in needed if n not in readme]
    check("README describes the three routes, their settings and secret names", not missing, ", ".join(missing))


TUFF_SECRET = "tf-fixture-8a41c07e2d"
BOTONS_TOKEN = "mdt-fixture-3f90b6d1c7"
TUFF_ROUTINE = "rt_fixture01"


class FakeBotons:
    """Botons' API for a manual run: 202 with the run, or a failure on demand."""

    def __init__(self):
        self.got: list[dict] = []
        self.fail = False
        self.queue_on_run = False
        self.runs: list[dict] | str | None = []  # what GET .../runs answers; None: it fails; a str: not JSON
        self.app = Starlette(routes=[Route("/api/routines/{routine}/run", self.run, methods=["POST"]),
                                     Route("/api/routines/{routine}/runs", self.list_runs, methods=["GET"])])

    async def list_runs(self, request: Request):
        if self.runs is None:
            return JSONResponse({"error": "busy"}, status_code=503)
        if isinstance(self.runs, str):
            return PlainTextResponse(self.runs)
        return JSONResponse(self.runs)

    async def run(self, request: Request):
        if self.fail:
            return JSONResponse({"error": "busy"}, status_code=503)
        self.got.append({"routine": request.path_params["routine"], "auth": request.headers.get("authorization"),
                         "type": request.headers.get("content-type"), "body": await request.body()})
        if self.queue_on_run:  # like Botons: the new run shows as queued until its turn starts
            self.runs = [{"status": "queued"}]
        return JSONResponse({"id": "run_fixture"}, status_code=202)


def tuff_settings(folder: Path, agents: str, botons_url: str | None, secret: str | None = TUFF_SECRET) -> Settings:
    folder.mkdir()
    (folder / "hook-relay.toml").write_text(
        f"[relay]\nstate_dir = {json.dumps(str(folder / 'state'))}\n[tuff.agents]\n{agents}\n")
    env = {"HOOK_RELAY_CONFIG": str(folder / "hook-relay.toml"), "HOOK_RELAY_HEALTH_TOKEN": HEALTH_TOKEN}
    if secret:
        env["HOOK_RELAY_TUFF_SECRET"] = secret
    if botons_url:
        env |= {"HOOK_RELAY_TUFF_ROUTINE_URL": botons_url, "HOOK_RELAY_TUFF_ROUTINE_KEY": BOTONS_TOKEN}
    return Settings.load(env)


async def tuff_checks(tmp: Path):
    botons = FakeBotons()
    delivery = {"event": "agent.assigned", "data": {"title": PAYLOAD_TEXT}}
    good = {"authorization": f"Bearer {TUFF_SECRET}"}
    async with serve(botons.app) as botons_url:
        settings = tuff_settings(tmp / "tuff", f'stb-r-pm = "{TUFF_ROUTINE}"', botons_url)
        async with serve(create_app(settings)) as url, httpx.AsyncClient(base_url=url) as http:
            h = (await health(http)).json()["sources"].get("tuff", {})
            check("tuff: health lists the source as configured, with its agents",
                  h.get("configured") is True and h.get("agents") == ["stb-r-pm"], json.dumps(h))

            r = await http.post("/tuff/stb-r-pm", json=delivery, headers=good)
            got = botons.got[0] if botons.got else {}
            check("tuff: a wake-up with the key answers 202 and starts one run", r.status_code == 202 and len(botons.got) == 1,
                  f"{r.status_code} {len(botons.got)}")
            check("tuff: the run is the agent's routine, started with the device token",
                  got.get("routine") == TUFF_ROUTINE and got.get("auth") == f"Bearer {BOTONS_TOKEN}", str(got.get("routine")))
            check("tuff: the run is a manual one: JSON with no payload",
                  got.get("type") == "application/json" and got.get("body") == b"{}", str(got.get("body")))
            check("tuff: the wake-up is logged without the delivery's text",
                  log_has("woke source=tuff", "agent=stb-r-pm") and PAYLOAD_TEXT not in LOG.text())
            h = (await health(http)).json()["sources"]["tuff"]
            check("tuff: health has the times of the last wake-up", bool(h.get("last_received")) and bool(h.get("last_forwarded")))

            before = len(botons.got)
            for label, headers in (("the key without Bearer", {"authorization": TUFF_SECRET}),
                                   ("the key after bearer in small letters and spaces", {"authorization": f"bearer   {TUFF_SECRET}"})):
                count = len(botons.got)
                r = await http.post("/tuff/stb-r-pm", json=delivery, headers=headers)
                check(f"tuff: {label} starts a run", r.status_code == 202 and len(botons.got) == count + 1, str(r.status_code))
            before = len(botons.got)
            for label, headers in (("a wrong key", {"authorization": "Bearer wrong"}), ("no key", {}),
                                   ("the key with text after it", {"authorization": f"Bearer {TUFF_SECRET}x"})):
                r = await http.post("/tuff/stb-r-pm", json=delivery, headers=headers)
                check(f"tuff: {label} answers 401 and starts nothing", r.status_code == 401 and len(botons.got) == before,
                      str(r.status_code))
            check("tuff: a wrong key is logged with its shape",
                  log_has("dropped source=tuff", "reason=wrong key (with Bearer, other length)"))
            r = await http.post("/tuff/someone-else", json=delivery, headers=good)
            check("tuff: an agent not listed answers 404 and starts nothing", r.status_code == 404 and len(botons.got) == before,
                  str(r.status_code))

            # Bursts: a queued run stands for the wake-ups behind it; a running one gets one more behind it.
            botons.runs = [{"status": "succeeded"}, {"status": "queued"}, {"status": "running"}]
            r = await http.post("/tuff/stb-r-pm", json=delivery, headers=good)
            check("tuff: with a run already queued the wake-up answers 202 and starts nothing",
                  r.status_code == 202 and r.json() == {"status": "waiting"} and len(botons.got) == before, r.text)
            check("tuff: the skipped wake-up is logged", log_has("skipped source=tuff", "agent=stb-r-pm"))
            for label, runs in (("a run in progress and none queued", [{"status": "running"}, {"status": "failed"}]),
                                ("the runs not readable", None), ("the runs not JSON", "nope")):
                botons.runs = runs
                count = len(botons.got)
                r = await http.post("/tuff/stb-r-pm", json=delivery, headers=good)
                check(f"tuff: with {label} the wake-up starts a run",
                      r.status_code == 202 and len(botons.got) == count + 1, f"{r.status_code} {len(botons.got) - count}")
            botons.runs = []
            count = len(botons.got)
            botons.queue_on_run = True
            answers = await asyncio.gather(*(http.post("/tuff/stb-r-pm", json=delivery, headers=good) for _ in range(5)))
            check("tuff: five wake-ups at once start one run",
                  len(botons.got) == count + 1 and all(a.status_code == 202 for a in answers), str(len(botons.got) - count))
            botons.queue_on_run = False
            botons.runs = []

            botons.fail = True
            r = await http.post("/tuff/stb-r-pm", json=delivery, headers=good)
            check("tuff: Botons refusing answers 502, so Tuff tries again", r.status_code == 502, str(r.status_code))
            check("tuff: the failure is logged with the status", log_has("wake failed source=tuff", "status=503"))
            botons.fail = False

    # Botons not reachable: 502. No key or no Botons address: 401, not configured.
    settings = tuff_settings(tmp / "tuff-down", f'stb-r-pm = "{TUFF_ROUTINE}"', "http://127.0.0.1:9")
    async with serve(create_app(settings)) as url, httpx.AsyncClient(base_url=url) as http:
        r = await http.post("/tuff/stb-r-pm", json=delivery, headers=good)
        check("tuff: Botons not reachable answers 502", r.status_code == 502, str(r.status_code))
    settings = tuff_settings(tmp / "tuff-bare", f'stb-r-pm = "{TUFF_ROUTINE}"', None)
    async with serve(create_app(settings)) as url, httpx.AsyncClient(base_url=url) as http:
        r = await http.post("/tuff/stb-r-pm", json=delivery, headers=good)
        h = (await health(http)).json()["sources"]["tuff"]
        check("tuff: without Botons' address and token it answers 401 and is not configured",
              r.status_code == 401 and h.get("configured") is False, f"{r.status_code} {json.dumps(h)}")

    # [tuff.ids]: a delivery for a listed agent that names another agent id is from another workspace.
    ours, theirs = "01a20d1a-8a6c-742e-8cfe-3f3dfd8a7fe6", "01a206c5-8f95-7070-9930-55450409ed83"
    async with serve(botons.app) as botons_url:
        settings = tuff_settings(tmp / "tuff-ids", f'stb-r-pm = "{TUFF_ROUTINE}"\n[tuff.ids]\nstb-r-pm = "{ours}"', botons_url)
        async with serve(create_app(settings)) as url, httpx.AsyncClient(base_url=url) as http:
            botons.runs, before = [], len(botons.got)
            r = await http.post("/tuff/stb-r-pm", json={"event": "agent.mentioned", "data": {"agent_id": ours}}, headers=good)
            check("tuff: with [tuff.ids], a delivery naming our agent's id starts a run",
                  r.status_code == 202 and len(botons.got) == before + 1, f"{r.status_code} {len(botons.got) - before}")
            botons.runs, before = [], len(botons.got)
            for label, data in (("another workspace's agent id", {"agent_id": theirs}), ("no agent id", {})):
                r = await http.post("/tuff/stb-r-pm", json={"event": "agent.mentioned", "data": data}, headers=good)
                check(f"tuff: with [tuff.ids], a delivery with {label} answers 200 and starts nothing",
                      r.status_code == 200 and r.json().get("status") == "dropped" and len(botons.got) == before,
                      f"{r.status_code} {len(botons.got) - before}")
            check("tuff: a delivery from another workspace is logged as dropped",
                  log_has("dropped source=tuff", "reason=other workspace agent=stb-r-pm"))

    for label, agents in (("a name with capitals", f'STB = "{TUFF_ROUTINE}"'), ("a value that is no routine id", 'stb = "nope"'),
                          ("a value that is not text", "stb = 7"),
                          ("an id in [tuff.ids] that is no uuid", f'stb = "{TUFF_ROUTINE}"\n[tuff.ids]\nstb = "nope"')):
        try:
            create_app(tuff_settings(tmp / f"tuff-bad-{abs(hash(label))}", agents, None))
            refused = False
        except ValueError:
            refused = True
        check(f"tuff: settings with {label} are refused", refused)

    text = LOG.text()
    leaks = [v for v in (TUFF_SECRET, BOTONS_TOKEN) if v in text]
    check("tuff: log holds neither key", not leaks, ", ".join(leaks))
    readme = (HERE / "README.md").read_text()
    missing = [n for n in ("POST /tuff/<agent>", "HOOK_RELAY_TUFF_SECRET", "HOOK_RELAY_TUFF_ROUTINE_URL", "[tuff.agents]", "[tuff.ids]", "HOOK_RELAY_TUFF_TOKEN_<NAME>")
               if n not in readme]
    check("README describes the Tuff route, its settings and secret names", not missing, ", ".join(missing))


PM_ID, CLAUDE_ID, PERSON_ID, STRANGER_ID = (f"0000000{n}-0000-7000-8000-000000000000" for n in "1234")
PM_TUFF_TOKEN, CLAUDE_TUFF_TOKEN = "tok-fixture-pm-51c2", "tok-fixture-claude-77e0"
NAMES_TASK = "0000000a-0000-7000-8000-000000000000"


def tuff_text(text: str, **more) -> dict:
    return {"type": "text", "text": text} | more


def tuff_comment(comment_id: str, author: str, *nodes, **more) -> dict:
    return {"id": comment_id, "author_id": author, "body": {"type": "doc", "content": [{"type": "paragraph", "content": list(nodes)}]}} | more


class FakeTuff:
    """Tuff's API, as far as mentions by name need it: who a token is, the people, one task, editing a comment."""

    def __init__(self):
        self.comments: list[dict] = []
        self.edits: list[dict] = []
        self.said: list[dict] = []
        self.down = False  # a task cannot be read
        self.calls: list[str] = []
        self.activity: list[dict] | None = None  # what GET /api/activity answers; None: 404
        self.app = Starlette(routes=[Route("/api/me", self.me), Route("/api/people", self.people),
                                     Route("/api/activity", self.feed),
                                     Route("/api/tasks/{task}", self.task),
                                     Route("/api/tasks/{task}/comments", self.say, methods=["POST"]),
                                     Route("/api/comments/{comment}", self.edit, methods=["PATCH"])])

    def who(self, request: Request) -> str | None:
        self.calls.append(f"{request.method} {request.url.path}")
        return {f"Bearer {PM_TUFF_TOKEN}": PM_ID, f"Bearer {CLAUDE_TUFF_TOKEN}": CLAUDE_ID}.get(request.headers.get("authorization"))

    async def me(self, request: Request):
        actor = self.who(request)
        return JSONResponse({"actor": {"id": actor}}) if actor else JSONResponse({}, status_code=401)

    async def people(self, request: Request):
        if not self.who(request):
            return JSONResponse({}, status_code=401)
        return JSONResponse([{"actor_id": PM_ID, "name": "Fixture PM"}, {"actor_id": CLAUDE_ID, "name": "Claude"},
                             {"actor_id": PERSON_ID, "name": "Fixture Person"}])

    async def feed(self, request: Request):
        if not self.who(request) or self.activity is None:
            return JSONResponse({}, status_code=404)
        at = int(request.query_params.get("cursor") or 0)  # two events a page, the cursor is where the next page starts
        more = str(at + 2) if at + 2 < len(self.activity) else None
        return JSONResponse({"events": self.activity[at:at + 2], "next_cursor": more})

    async def task(self, request: Request):
        if self.down:
            return JSONResponse({}, status_code=503)
        if not self.who(request) or request.path_params["task"] != NAMES_TASK:
            return JSONResponse({}, status_code=404)
        return JSONResponse({"task": {"id": NAMES_TASK}, "comments": self.comments})

    async def say(self, request: Request):
        actor = self.who(request)
        if not actor:
            return JSONResponse({}, status_code=401)
        self.said.append({"task": request.path_params["task"], "by": actor, "body": json.dumps((await request.json())["body"])})
        return JSONResponse({"id": "c-said"}, status_code=201)

    async def edit(self, request: Request):
        actor = self.who(request)
        comment = next((c for c in self.comments if c["id"] == request.path_params["comment"]), None)
        if comment is None or comment["author_id"] != actor:
            return JSONResponse({"error": {"code": "forbidden"}}, status_code=403)
        comment["body"] = (await request.json())["body"]
        self.edits.append({"id": comment["id"], "by": actor})
        return JSONResponse({"ok": True})


def tuff_event(event_id: str, action: str, actor: str, at: str, **meta) -> dict:
    return {"id": event_id, "action": action, "object_type": "task", "object_id": NAMES_TASK, "actor_id": actor, "at": at,
            "project_key": "SIT", "object_number": 4, "meta": meta}


async def tuff_wake_checks(relay, tuff, botons, programs, http, good):
    """Wake-ups the relay makes for hand-overs between agents that Tuff held back."""
    wakes = relay.tuff_wakes
    wakes.grace = 0.05
    wakes.delivered.clear()  # the deliveries of the checks before this one
    await relay.tuff_names.learn()
    now = datetime.now(UTC)

    def at(seconds: float = 0.0) -> str:
        return (now + timedelta(seconds=seconds)).isoformat().replace("+00:00", "Z")

    def runs() -> int:
        return len(programs.of("claude"))

    # The PM mentions Claude in a comment and Tuff sends nothing: the relay wakes Claude with the task's handle.
    tuff.comments = [tuff_comment("w-1", PM_ID, tuff_text(f"@{CLAUDE_ID} what do you think?"), created_at=at()),
                     tuff_comment("w-old", PM_ID, tuff_text(f"@{PERSON_ID} earlier."), created_at=at(-600))]
    before, started = runs(), len(botons.got)
    await wakes.look([tuff_event("e-1", "task.comment", PM_ID, at())])
    await until(lambda: runs() == before + 1)
    prompt = programs.of("claude")[-1]["args"][2] if runs() > before else ""
    check("tuff wake: a mention between agents that Tuff did not deliver wakes the agent, with the task's handle",
          runs() == before + 1 and "SIT-4" in prompt and "my_mentions" not in prompt and PAYLOAD_TEXT not in prompt, prompt[:80])
    check("tuff wake: the wake-up is logged", log_has("wake-up made source=tuff", "agent=claude", f"task={NAMES_TASK}"))
    check("tuff wake: the author of the comment is not woken by it", len(botons.got) == started)
    await wakes.look([tuff_event("e-1", "task.comment", PM_ID, at())])
    await asyncio.sleep(0.3)
    check("tuff wake: the same activity again wakes nobody", runs() == before + 1)

    # Tuff delivered it itself: the relay adds nothing.
    tuff.comments = [tuff_comment("w-2", PM_ID, tuff_text("again "), {"type": "mention", "attrs": {"id": CLAUDE_ID, "label": "Claude"}},
                                  created_at=at(1))]
    delivery = {"event": "agent.mentioned", "data": {"object_type": "task", "object_id": NAMES_TASK, "handle": "SIT-4", "relay": True}}
    await http.post("/tuff/claude", json=delivery, headers=good | {"x-delivery-id": "w-d-1"})
    await until(lambda: runs() == before + 2)
    prompt = programs.of("claude")[-1]["args"][2]
    check("tuff wake: a delivery that claims to be the relay's own is treated as Tuff's", "my_mentions" in prompt, prompt[:80])
    await wakes.look([tuff_event("e-2", "task.comment", PM_ID, at(1))])
    await asyncio.sleep(0.3)
    check("tuff wake: a mention Tuff delivered itself gets no second wake-up", runs() == before + 2, str(runs() - before))

    # Claude gives the task to the PM: the PM's routine is started in Botons.
    botons.runs = []
    await wakes.look([tuff_event("e-3", "task.update", CLAUDE_ID, at(2), given_ids=[PM_ID, PERSON_ID])])
    await until(lambda: len(botons.got) == started + 1)
    check("tuff wake: a task one agent gives another starts that agent's routine",
          len(botons.got) == started + 1 and botons.got[-1]["body"] == b"{}", str(len(botons.got) - started))
    await wakes.look([tuff_event("e-3c", "task.create", CLAUDE_ID, at(2.5), given_ids=[PM_ID])])
    await until(lambda: len(botons.got) == started + 2)
    check("tuff wake: a task one agent makes already given to another starts that agent's routine", len(botons.got) == started + 2)
    await wakes.look([tuff_event("e-3d", "task.create", CLAUDE_ID, at(2.6))])
    started += 1
    await wakes.look([tuff_event("e-4", "task.update", CLAUDE_ID, at(3), moved_to="In Review"),
                      tuff_event("e-5", "task.comment", PERSON_ID, at(3)),
                      {"id": "e-6", "action": "file.update", "object_type": "file", "object_id": NAMES_TASK, "actor_id": CLAUDE_ID, "at": at(3)}])
    await asyncio.sleep(0.3)
    check("tuff wake: a move, a person's comment and activity outside tasks wake nobody",
          len(botons.got) == started + 1 and runs() == before + 2)

    # The relay's own limit: one hand-over too many is not woken and is said once on the task; a person starts the count again.
    wakes.limit, wakes.hops[NAMES_TASK] = 2, 0
    for n in range(4):
        await wakes.look([tuff_event(f"e-l{n}", "task.update", CLAUDE_ID, at(10 + n), given_ids=[PM_ID])])
    await until(lambda: len(botons.got) == started + 3)
    await asyncio.sleep(0.3)
    check("tuff wake: past the limit of hand-overs nobody is woken", len(botons.got) == started + 3, str(len(botons.got) - started))
    check("tuff wake: the stop is said once on the task and logged",
          len(tuff.said) == 1 and tuff.said[0]["task"] == NAMES_TASK and "2 hand-overs" in tuff.said[0]["body"]
          and log_has("hand-overs stopped source=tuff", f"task={NAMES_TASK}"), json.dumps(tuff.said)[:200])
    await wakes.look([tuff_event("e-p", "task.comment", PERSON_ID, at(20)),
                      tuff_event("e-l9", "task.update", CLAUDE_ID, at(21), given_ids=[PM_ID])])
    await until(lambda: len(botons.got) == started + 4)
    check("tuff wake: after a person's activity on the task the agents are woken again", len(botons.got) == started + 4)
    wakes.limit = 20

    # One delivery stands for one activity: a second mention right after a delivered one is still woken.
    wakes.delivered.clear()
    tuff.comments = [tuff_comment("w-5", PM_ID, tuff_text(f"@{CLAUDE_ID} first."), created_at=at(40)),
                     tuff_comment("w-6", PM_ID, tuff_text(f"@{CLAUDE_ID} second."), created_at=at(45))]
    count = runs()
    wakes.delivered[("claude", NAMES_TASK, "agent.mentioned")] = [(now + timedelta(seconds=40)).timestamp()]
    await wakes.look([tuff_event("e-9", "task.comment", PM_ID, at(40)), tuff_event("e-10", "task.comment", PM_ID, at(45))])
    await until(lambda: runs() == count + 1)
    await asyncio.sleep(0.3)
    check("tuff wake: a delivery stands for one activity, the next one is woken by the relay", runs() == count + 1, str(runs() - count))

    # A delivery of another kind does not stand for this activity: a mention's delivery leaves a task given unwoken.
    wakes.delivered.clear()
    wakes.delivered[("stb-r-pm", NAMES_TASK, "agent.mentioned")] = [(now + timedelta(seconds=46)).timestamp()]
    got = len(botons.got)
    await wakes.look([tuff_event("e-k", "task.update", CLAUDE_ID, at(46), given_ids=[PM_ID])])
    await until(lambda: len(botons.got) == got + 1)
    check("tuff wake: a mention's delivery does not stand for a task given", len(botons.got) == got + 1)

    # Two comments seconds apart: each activity is matched to one comment, so the mention counts once.
    tuff.comments = [tuff_comment("w-a", PM_ID, tuff_text(f"@{CLAUDE_ID} look."), created_at=at(47)),
                     tuff_comment("w-b", PM_ID, tuff_text("status: still going"), created_at=at(48.5))]
    wakes.hops.clear()
    count = runs()
    await wakes.look([tuff_event("e-a", "task.comment", PM_ID, at(47)), tuff_event("e-b", "task.comment", PM_ID, at(48.5))])
    await until(lambda: runs() == count + 1)
    await asyncio.sleep(0.3)
    check("tuff wake: two comments seconds apart count the mention once",
          wakes.hops.get(NAMES_TASK) == 1 and runs() == count + 1, f"{wakes.hops.get(NAMES_TASK)} {runs() - count}")

    # The task cannot be read: the activity is looked at again at the next look.
    held, tuff.comments = tuff.comments, [tuff_comment("w-7", PM_ID, tuff_text(f"@{CLAUDE_ID} third."), created_at=at(50))]
    tuff.down = True
    count = runs()
    await wakes.look([tuff_event("e-11", "task.comment", PM_ID, at(50))])
    check("tuff wake: an activity whose task cannot be read is kept", len(wakes.undone) == 1 and runs() == count)
    tuff.down = False
    await wakes.look([])
    await until(lambda: runs() == count + 1)
    check("tuff wake: the kept activity wakes the agent at the next look", runs() == count + 1 and not wakes.undone)

    # Botons refuses the wake-up: it is made again.
    wakes.retry_seconds = 0.4
    botons.fail, got = True, len(botons.got)
    await wakes.look([tuff_event("e-12", "task.update", CLAUDE_ID, at(60), given_ids=[PM_ID])])
    await asyncio.sleep(0.2)
    botons.fail = False
    await until(lambda: len(botons.got) == got + 1)
    check("tuff wake: a wake-up the agent's side refuses is made again", len(botons.got) == got + 1)
    wakes.retry_seconds = 0.05
    botons.fail = True
    await wakes.look([tuff_event("e-13", "task.update", CLAUDE_ID, at(61), given_ids=[PM_ID])])
    await until(lambda: log_has("wake-up given up source=tuff", "agent=stb-r-pm"))
    check("tuff wake: after its tries a refused wake-up is given up and logged", log_has("wake-up given up source=tuff", "agent=stb-r-pm"))
    botons.fail = False
    wakes.hops.clear()

    # End to end: the activity a look brings in reaches the wake-ups; a token's first look wakes nobody.
    names = relay.tuff_names
    tuff.comments = [tuff_comment("w-3", PM_ID, tuff_text(f"@{CLAUDE_ID} over to you."), created_at=at(30))]
    tuff.activity = [tuff_event("e-7", "task.comment", PM_ID, at(30))]
    names.since = {}
    await names.recent()
    check("tuff wake: what a token's first look finds is history, not news", names.fresh == [])
    held_activity, tuff.activity = tuff.activity, []
    names.since = {}
    await names.recent()
    tuff.activity = held_activity
    await names.recent()
    check("tuff wake: after a first look that found nothing, the next one brings news", {e["id"] for e in names.fresh} == {"e-7"}, str(names.fresh)[:120])
    names.since = {}
    await names.recent()
    names.actors = {}  # nobody learnt yet: following must still find out who the agents are
    names.news = []
    tuff.activity.insert(0, tuff_event("e-8", "task.comment", PM_ID, at(31)))
    tuff.comments.append(tuff_comment("w-4", PM_ID, tuff_text(f"@{CLAUDE_ID} and this."), created_at=at(31)))
    names.activity_seconds = 0.05
    count = runs()
    following = asyncio.create_task(names.follow())
    await until(lambda: runs() == count + 1)
    following.cancel()
    names.activity_seconds = 60.0
    check("tuff wake: new activity found by following wakes the agent it names", runs() == count + 1, str(runs() - count))
    names.since, tuff.activity, tuff.comments = {}, None, []


async def tuff_names_checks(tmp: Path):
    text = tuff_names.with_names
    people = {PM_ID: "Fixture PM", PERSON_ID: "Fixture Person"}
    mention = {"type": "mention", "attrs": {"id": PM_ID, "label": "Fixture PM"}}
    doc = tuff_comment("c", CLAUDE_ID, tuff_text(f"@{PM_ID} look at "), tuff_text("this", marks=[{"type": "bold"}]),
                       tuff_text(f", then @{PERSON_ID}."))["body"]
    new, changed = text(doc, people)
    para = new["content"][0]["content"]
    check("tuff names: a written mention becomes a real one with the name, the other words kept",
          changed and para == [mention, tuff_text(" look at "), tuff_text("this", marks=[{"type": "bold"}]), tuff_text(", then "),
                               {"type": "mention", "attrs": {"id": PERSON_ID, "label": "Fixture Person"}}, tuff_text(".")], json.dumps(para))
    check("tuff names: the comment given is not changed in place", doc["content"][0]["content"][0]["text"].startswith("@"))
    for label, node in (("an id of nobody here", tuff_text(f"@{STRANGER_ID} hello")),
                        ("an id inside code", tuff_text(f"@{PM_ID}", marks=[{"type": "code"}])),
                        ("an id with no @", tuff_text(f"{PM_ID} hello")),
                        ("an id with more after it", tuff_text(f"@{PM_ID}0 hello"))):
        same, changed = text({"type": "doc", "content": [{"type": "paragraph", "content": [node]}]}, people)
        check(f"tuff names: {label} is left alone", not changed and same["content"][0]["content"] == [node])
    block = {"type": "doc", "content": [{"type": "codeBlock", "content": [tuff_text(f"@{PM_ID}")]}]}
    check("tuff names: a code block is left alone", not text(block, people)[1])
    nested = {"type": "doc", "content": [{"type": "bulletList", "content": [{"type": "listItem", "content": [
        {"type": "paragraph", "content": [tuff_text(f"ask @{PM_ID}")]}]}]}]}
    new, changed = text(nested, people)
    check("tuff names: a mention inside a list is found",
          changed and new["content"][0]["content"][0]["content"][0]["content"] == [tuff_text("ask "), mention])

    tuff, botons, programs = FakeTuff(), FakeBotons(), FakePrograms()
    good = {"authorization": f"Bearer {TUFF_SECRET}"}
    delivery = {"event": "agent.mentioned", "data": {"object_type": "task", "object_id": NAMES_TASK, "handle": "SIT-4", "what": PAYLOAD_TEXT}}
    async with serve(tuff.app) as tuff_url, serve(botons.app) as botons_url:
        folder = tmp / "tuff-names"
        folder.mkdir()
        (folder / "hook-relay.toml").write_text(
            f"[relay]\nstate_dir = {json.dumps(str(folder / 'state'))}\n[tuff]\napi = {json.dumps(tuff_url)}\n"
            f"[tuff.agents]\nstb-r-pm = \"{TUFF_ROUTINE}\"\nno-token = \"{TUFF_ROUTINE}\"\n" + CLAUDE_TOML)
        env = {"HOOK_RELAY_CONFIG": str(folder / "hook-relay.toml"), "HOOK_RELAY_HEALTH_TOKEN": HEALTH_TOKEN,
               "HOOK_RELAY_TUFF_SECRET": TUFF_SECRET, "HOOK_RELAY_TUFF_ROUTINE_URL": botons_url,
               "HOOK_RELAY_TUFF_ROUTINE_KEY": BOTONS_TOKEN, "HOOK_RELAY_TUFF_TOKEN_STB_R_PM": PM_TUFF_TOKEN,
               "HOOK_RELAY_TUFF_TOKEN_CLAUDE": CLAUDE_TUFF_TOKEN}
        app = create_app(Settings.load(env))
        relay = app.state.relay
        relay.tuff_claudes["claude"].run = programs
        relay.tuff_run_poll_seconds = 0.05
        async with serve(app) as url, httpx.AsyncClient(base_url=url) as http:
            h = (await health(http)).json()["sources"]["tuff"]
            check("tuff names: health names the agents whose token the relay holds", h.get("names") == ["claude", "stb-r-pm"], json.dumps(h))

            # The PM mentioned Claude: the delivery to Claude makes the relay rewrite the PM's comment with the PM's token.
            tuff.comments = [
                tuff_comment("c-pm", PM_ID, tuff_text(f"@{CLAUDE_ID} which list?")),
                tuff_comment("c-person", PERSON_ID, tuff_text(f"@{CLAUDE_ID} typed by hand")),
                tuff_comment("c-ask", PM_ID, tuff_text(f"@{PERSON_ID} which one?"), choices=["a", "b"]),
                tuff_comment("c-plain", CLAUDE_ID, tuff_text("no mention here")),
            ]
            programs.hold = asyncio.Event()
            r = await http.post("/tuff/claude", json=delivery, headers=good | {"x-delivery-id": "n-1"})
            await until(lambda: len(tuff.edits) == 1)
            first = tuff.comments[0]["body"]["content"][0]["content"]
            check("tuff names: a delivery about a task rewrites the agent's comment with that agent's token",
                  r.status_code == 202 and tuff.edits == [{"id": "c-pm", "by": PM_ID}]
                  and first == [{"type": "mention", "attrs": {"id": CLAUDE_ID, "label": "Claude"}}, tuff_text(" which list?")], json.dumps(tuff.edits))
            check("tuff names: a person's comment, a question and a comment with no mention are left alone",
                  [c["id"] for c in tuff.comments if json.dumps(c["body"]).count('"mention"')] == ["c-pm"])
            check("tuff names: the rewrite is logged with the count, no text", log_has("names fixed source=tuff", f"task={NAMES_TASK}", "comments=1"))

            # Claude answers meanwhile; when its run ends the relay looks again.
            tuff.comments.append(tuff_comment("c-claude", CLAUDE_ID, tuff_text(f"@{PM_ID} it is in Done.")))
            programs.hold.set()
            await until(lambda: len(tuff.edits) == 2)
            check("tuff names: when the answer run ends, what the agent wrote meanwhile is rewritten",
                  tuff.edits[-1] == {"id": "c-claude", "by": CLAUDE_ID}, json.dumps(tuff.edits))
            programs.hold = None

            # A Botons agent: looked at on the delivery, and again when its run in Botons has ended.
            botons.runs = [{"status": "running"}]
            r = await http.post("/tuff/stb-r-pm", json=delivery, headers=good)
            await asyncio.sleep(0.3)
            tuff.comments.append(tuff_comment("c-pm-2", PM_ID, tuff_text(f"Done. @{CLAUDE_ID} over to you.")))
            edits = len(tuff.edits)
            await asyncio.sleep(0.3)
            check("tuff names: while the Botons run is at work nothing more is rewritten", r.status_code == 202 and len(tuff.edits) == edits)
            botons.runs = [{"status": "succeeded"}]
            await until(lambda: len(tuff.edits) == edits + 1)
            check("tuff names: when the Botons run has ended, what the agent wrote is rewritten",
                  tuff.edits[-1] == {"id": "c-pm-2", "by": PM_ID}, json.dumps(tuff.edits))

            # Runs that cannot be read are not an ended run; a wake-up skipped for a queued run is watched too.
            botons.runs = [{"status": "queued"}]
            r = await http.post("/tuff/stb-r-pm", json=delivery, headers=good)
            botons.runs = None
            await asyncio.sleep(0.3)
            tuff.comments.append(tuff_comment("c-pm-3", PM_ID, tuff_text(f"@{CLAUDE_ID} once more.")))
            await asyncio.sleep(0.3)
            check("tuff names: while the runs cannot be read nothing is rewritten",
                  r.json() == {"status": "waiting"} and len(tuff.edits) == edits + 1, json.dumps(tuff.edits))
            botons.runs = []
            await until(lambda: len(tuff.edits) == edits + 2)
            check("tuff names: a wake-up skipped for a queued run is still followed to that run's end",
                  tuff.edits[-1] == {"id": "c-pm-3", "by": PM_ID}, json.dumps(tuff.edits))
            edits += 1

            # A second mention arrives while an answer is at work: both tasks are looked at when the last run ends.
            programs.hold = asyncio.Event()
            runs_before = len(programs.of("claude"))
            await http.post("/tuff/claude", json=delivery, headers=good | {"x-delivery-id": "n-2"})
            await until(lambda: len(programs.of("claude")) == runs_before + 1)
            await http.post("/tuff/claude", json=delivery, headers=good | {"x-delivery-id": "n-3"})
            await asyncio.sleep(0.2)
            tuff.comments.append(tuff_comment("c-claude-2", CLAUDE_ID, tuff_text(f"@{PM_ID} second answer.")))
            still = len(tuff.edits)
            programs.hold.set()
            await until(lambda: len(tuff.edits) == still + 1)
            check("tuff names: with a run waiting behind another, the rewrite comes after the last one",
                  len(programs.of("claude")) == runs_before + 2 and tuff.edits[-1] == {"id": "c-claude-2", "by": CLAUDE_ID}, json.dumps(tuff.edits[-2:]))
            programs.hold = None
            edits = len(tuff.edits) - 1

            # One token Tuff refuses: the other agent's comments are still rewritten.
            kept = dict(relay.tuff_names.tokens)
            relay.tuff_names.tokens = {"stb-r-pm": "tok-fixture-expired", "claude": CLAUDE_TUFF_TOKEN}
            relay.tuff_names.actors = {}
            tuff.comments.append(tuff_comment("c-claude-3", CLAUDE_ID, tuff_text(f"@{PM_ID} third.")))
            await relay.tuff_names.tidy(NAMES_TASK)
            check("tuff names: a token Tuff refuses does not stop the other agent's comments",
                  tuff.edits[-1] == {"id": "c-claude-3", "by": CLAUDE_ID} and log_has("token not usable source=tuff", "agent=stb-r-pm"))
            # A token Tuff took earlier ends: one look fails, the next one works with the token that is left.
            relay.tuff_names.actors = {PM_ID: "tok-fixture-expired", CLAUDE_ID: CLAUDE_TUFF_TOKEN}
            tuff.comments.append(tuff_comment("c-claude-4", CLAUDE_ID, tuff_text(f"@{PM_ID} fourth.")))
            await relay.tuff_names.tidy(NAMES_TASK)
            await relay.tuff_names.tidy(NAMES_TASK)
            check("tuff names: after a token that worked ends, the next look works again",
                  tuff.edits[-1] == {"id": "c-claude-4", "by": CLAUDE_ID}, json.dumps(tuff.edits[-1]))
            relay.tuff_names.tokens, relay.tuff_names.actors = kept, {}
            edits = len(tuff.edits) - 1

            # No delivery at all (Tuff held the wake-up back): the comment is found through Tuff's activity.
            names = relay.tuff_names
            tuff.comments.append(tuff_comment("c-quiet", CLAUDE_ID, tuff_text(f"@{PERSON_ID} for you.")))
            tuff.activity = [{"action": "task.comment", "object_id": NAMES_TASK, "at": "2026-01-01T10:00:00.000Z"},
                             {"action": "task.update", "object_id": STRANGER_ID, "at": "2026-01-01T09:00:00.000Z"},
                             {"action": "task.comment", "object_id": "../me", "at": "2026-01-01T08:00:00.000Z"}]
            found = await names.recent()
            check("tuff names: the activity gives the tasks with a new comment, and only those", found == {NAMES_TASK}, str(found))
            check("tuff names: the same activity again gives nothing", await names.recent() == set())
            other = "0000000b-0000-7000-8000-000000000000"
            tuff.activity = [{"action": "task.update", "object_id": STRANGER_ID, "at": f"2026-01-01T10:3{n}:00.000Z"} for n in "543"] + [
                {"action": "task.comment", "object_id": other, "at": "2026-01-01T10:20:00.000Z"}] + tuff.activity
            check("tuff names: a comment on a later page of the activity is found", await names.recent() == {other})
            kept = dict(names.since)
            tuff.activity, held = None, tuff.activity
            await names.recent()
            check("tuff names: activity that cannot be read keeps the last look", names.since == kept)
            tuff.activity = held
            gone = await names.tidy(other)
            check("tuff names: a task no token may see, or that is gone, is nothing to do and no failure", gone == 0)
            held_actors, names.actors = names.actors, {}
            try:
                await names.task(other)
                raised = False
            except httpx.HTTPError:
                raised = True
            names.actors = held_actors
            check("tuff names: with nobody to read a task with, reading it fails so it is tried again", raised)
            names.pending = {other: 0}
            tuff.activity.insert(0, {"action": "task.comment", "object_id": NAMES_TASK, "at": "2026-01-01T11:00:00.000Z"})
            names.activity_seconds = 0.05
            before_follow = len(tuff.edits)
            following = asyncio.create_task(names.follow())
            await until(lambda: len(tuff.edits) == before_follow + 1)
            check("tuff names: a comment no delivery told of is rewritten by following the activity",
                  tuff.edits[-1] == {"id": "c-quiet", "by": CLAUDE_ID}, json.dumps(tuff.edits[-1]))
            tuff.activity = None
            await asyncio.sleep(0.2)
            check("tuff names: activity that cannot be read does not end the following", not following.done())
            check("tuff names: a task that is gone does not stay for the next look", other not in names.pending, str(names.pending))
            tuff.down = True
            names.pending = {NAMES_TASK: 0}
            await until(lambda: names.pending.get(NAMES_TASK, 0) >= 1)
            check("tuff names: a task whose rewrite failed stays for the next look",
                  log_has("names not fixed source=tuff", f"task={NAMES_TASK}"), str(names.pending))
            await until(lambda: NAMES_TASK not in names.pending)
            check("tuff names: after its tries a task that keeps failing is given up and logged",
                  log_has("names given up source=tuff", f"task={NAMES_TASK}"))
            tuff.down = False
            names.pending = {}
            following.cancel()
            names.activity_seconds = 60.0
            edits = len(tuff.edits) - 1

            await tuff_wake_checks(relay, tuff, botons, programs, http, good)
            edits = len(tuff.edits) - 1

            # Nothing to do: no edit. Not a task, or no id: Tuff is not asked.
            calls = len(tuff.calls)
            await relay.tuff_names.tidy(NAMES_TASK)
            check("tuff names: a task with nothing left to rewrite gets no edit", len(tuff.edits) == edits + 1)
            calls = len(tuff.calls)
            for data in ({"object_type": "post", "object_id": NAMES_TASK}, {"object_type": "task", "object_id": "../me"}, {"object_type": "task"}):
                await http.post("/tuff/claude", json={"event": "agent.mentioned", "data": data}, headers=good)
            await asyncio.sleep(0.2)
            check("tuff names: a delivery that is no task, or has no proper id, asks Tuff nothing", len(tuff.calls) == calls, str(tuff.calls[calls:]))

            # Tuff refusing: logged, and the relay still answers.
            tuff.comments = [tuff_comment("c-other", PM_ID, tuff_text(f"@{CLAUDE_ID} again"))]
            tuff.comments[0]["author_id"] = PM_ID
            relay.tuff_names.actors = {PM_ID: CLAUDE_TUFF_TOKEN}  # as if the token were not the author's
            relay.tuff_names.tokens = {"stb-r-pm": CLAUDE_TUFF_TOKEN}
            await relay.tuff_names.tidy(NAMES_TASK)
            check("tuff names: an edit Tuff refuses is logged and changes nothing",
                  log_has("names not fixed source=tuff", "error=Refused") and "mention" not in json.dumps(tuff.comments[0]["body"]))

    # No token at all: nothing is asked of Tuff.
    tuff = FakeTuff()
    async with serve(tuff.app) as tuff_url, serve(botons.app) as botons_url:
        folder = tmp / "tuff-names-none"
        folder.mkdir()
        (folder / "hook-relay.toml").write_text(
            f"[relay]\nstate_dir = {json.dumps(str(folder / 'state'))}\n[tuff]\napi = {json.dumps(tuff_url)}\n"
            f"[tuff.agents]\nstb-r-pm = \"{TUFF_ROUTINE}\"\n")
        env = {"HOOK_RELAY_CONFIG": str(folder / "hook-relay.toml"), "HOOK_RELAY_HEALTH_TOKEN": HEALTH_TOKEN,
               "HOOK_RELAY_TUFF_SECRET": TUFF_SECRET, "HOOK_RELAY_TUFF_ROUTINE_URL": botons_url, "HOOK_RELAY_TUFF_ROUTINE_KEY": BOTONS_TOKEN}
        async with serve(create_app(Settings.load(env))) as url, httpx.AsyncClient(base_url=url) as http:
            r = await http.post("/tuff/stb-r-pm", json=delivery, headers=good)
            await asyncio.sleep(0.2)
            check("tuff names: with no agent's token the wake-up works and Tuff is not asked", r.status_code == 202 and not tuff.calls, str(tuff.calls))
    try:
        folder = tmp / "tuff-names-bad"
        folder.mkdir()
        (folder / "hook-relay.toml").write_text(f"[tuff]\napi = \"https://usetuff.com/x?y\"\n[tuff.agents]\nstb-r-pm = \"{TUFF_ROUTINE}\"\n")
        create_app(Settings.load({"HOOK_RELAY_CONFIG": str(folder / "hook-relay.toml"), "HOOK_RELAY_TUFF_SECRET": TUFF_SECRET}))
        refused = False
    except ValueError:
        refused = True
    check("tuff names: [tuff] api that is no plain address is refused", refused)
    leaks = [v for v in (PM_TUFF_TOKEN, CLAUDE_TUFF_TOKEN) if v in LOG.text()]
    check("tuff names: log holds no agent's token", not leaks, ", ".join(leaks))


CLAUDE_TOML = """
[tuff.claude.claude]
claude = "/opt/fixture/claude"
mcp_config = "/opt/fixture/mcp.json"
answer_dir = "/opt/fixture"
t3 = "/opt/fixture/t3"
t3_home = "/opt/fixture/t3home"
model = "fixture-model"
[tuff.claude.claude.projects]
SIT = "/srv/fixture/site"
OPS = { folder = "/srv/fixture/ops", base = "trunk" }
"""


class FakePrograms:
    """Stands in for the programs the relay starts: remembers each call, answers like t3 or claude."""

    def __init__(self):
        self.calls: list[dict] = []
        self.fail_t3 = False
        self.listed: list[dict] = []  # what `t3 thread list` answers
        self.hold: asyncio.Event | None = None  # a claude run waits on this, to look like one at work

    async def __call__(self, args, cwd, env, stdin, seconds):
        self.calls.append({"args": args, "cwd": cwd, "env": env, "stdin": stdin})
        if args[0].endswith("/t3"):
            if args[2] == "list":
                return 0, json.dumps(self.listed)
            if self.fail_t3:
                return 1, ""
            return 0, json.dumps({"threadId": f"mcp:00000000-0000-4000-8000-{len(self.calls):012d}"})
        if self.hold is not None:
            await self.hold.wait()
        return 0, "done"

    def of(self, program: str) -> list[dict]:
        return [c for c in self.calls if c["args"][0].endswith("/" + program)]


def tuff_delivery(event: str, handle: str | None = "SIT-4", kind: str = "task") -> dict:
    data = {"object_type": kind, "title": PAYLOAD_TEXT, "by_name": "Fixture Person", "what": PAYLOAD_TEXT}
    return {"event": event, "data": data | ({"handle": handle} if handle else {})}


async def tuff_claude_checks(tmp: Path):
    before = os.environ.get("HOOK_RELAY_FIXTURE_KEY")
    os.environ["HOOK_RELAY_FIXTURE_KEY"] = "must-not-be-passed-on"
    try:
        await tuff_claude_checks_with_key(tmp)
    finally:
        if before is None:
            os.environ.pop("HOOK_RELAY_FIXTURE_KEY", None)
        else:
            os.environ["HOOK_RELAY_FIXTURE_KEY"] = before


async def tuff_claude_checks_with_key(tmp: Path):
    folder = tmp / "tuff-claude"
    folder.mkdir()
    (folder / "hook-relay.toml").write_text(f"[relay]\nstate_dir = {json.dumps(str(folder / 'state'))}\n" + CLAUDE_TOML)
    env = {"HOOK_RELAY_CONFIG": str(folder / "hook-relay.toml"), "HOOK_RELAY_HEALTH_TOKEN": HEALTH_TOKEN,
           "HOOK_RELAY_TUFF_SECRET": TUFF_SECRET}
    good = {"authorization": f"Bearer {TUFF_SECRET}"}
    app = create_app(Settings.load(env))
    programs = FakePrograms()
    claude = app.state.relay.tuff_claudes["claude"]
    claude.run = programs

    async def post(body, delivery=None, headers=good):
        return await http.post("/tuff/claude", json=body, headers=headers | ({"x-delivery-id": delivery} if delivery else {}))

    async with serve(app) as url, httpx.AsyncClient(base_url=url) as http:
        h = (await health(http)).json()["sources"]["tuff"]
        check("tuff claude: health lists the agent, configured with no Botons address", h.get("configured") is True and h.get("claude") == ["claude"],
              json.dumps(h))
        r = await post(tuff_delivery("agent.mentioned"), headers={"authorization": "Bearer nope"})
        check("tuff claude: a wrong key answers 401 and starts nothing", r.status_code == 401 and not programs.calls, str(r.status_code))

        # A mention: one background run, with Tuff's tools and read-only tools, and nothing of the delivery.
        r = await post(tuff_delivery("agent.mentioned"), "d-1")
        await until(lambda: len(programs.of("claude")) == 1)
        run = programs.of("claude")[0] if programs.of("claude") else {"args": [], "env": {}}
        args = run["args"]
        check("tuff claude: a mention answers 202 and starts one background run, no T3 Code thread",
              r.status_code == 202 and r.json() == {"status": "answering"} and len(programs.of("claude")) == 1 and not programs.of("t3"), r.text)
        check("tuff claude: the run has only Tuff's server and tools that change nothing",
              "--strict-mcp-config" in args and args[args.index("--mcp-config") + 1] == "/opt/fixture/mcp.json"
              and args[args.index("--tools") + 1] == "Read,Grep,Glob,WebSearch,WebFetch"
              and args[args.index("--allowedTools") + 1] == "mcp__tuff-agent" and args[args.index("--model") + 1] == "fixture-model", str(args[3:]))
        check("tuff claude: the run gets fixed words, nothing people wrote, and none of the relay's keys",
              PAYLOAD_TEXT not in json.dumps(args) and "my_mentions" in args[2] and run["cwd"] == "/opt/fixture"
              and not [k for k in run["env"] if k.startswith("HOOK_RELAY_")], str([k for k in run["env"] if k.startswith("HOOK_RELAY_")]))
        r = await post(tuff_delivery("agent.mentioned"), "d-1")
        check("tuff claude: the same delivery again starts nothing", r.json() == {"status": "seen"} and len(programs.of("claude")) == 1, r.text)

        # Mentions while a run is at work: one more run after it, however many arrive.
        programs.hold = asyncio.Event()
        await post(tuff_delivery("agent.mentioned"), "d-2")
        await until(lambda: len(programs.of("claude")) == 2)
        answers = [await post(tuff_delivery("agent.mentioned"), f"d-busy-{i}") for i in range(3)]
        check("tuff claude: mentions during a run wait for it", all(a.json() == {"status": "answer waits"} for a in answers)
              and len(programs.of("claude")) == 2, str([a.text for a in answers]))
        programs.hold.set()
        await until(lambda: len(programs.of("claude")) == 3)
        await asyncio.sleep(0.1)
        check("tuff claude: one more run stands for all of them", len(programs.of("claude")) == 3, str(len(programs.of("claude"))))
        programs.hold = None

        # A background run that fails is tried once more, and only once.
        claude.retry_seconds = 0.01
        count = len(programs.of("claude"))
        real = programs.__call__

        async def claude_fails(args, cwd, env, stdin, seconds):
            await real(args, cwd, env, stdin, seconds)
            return (1, "") if args[0].endswith("/claude") else (0, "{}")

        claude.run = claude_fails
        await post(tuff_delivery("agent.mentioned"), "d-fail")
        await until(lambda: len(programs.of("claude")) == count + 2)
        await asyncio.sleep(0.2)
        claude.run = programs
        check("tuff claude: a background run that fails is tried once more, and only once",
              len(programs.of("claude")) == count + 2 and not claude.answering, str(len(programs.of("claude")) - count))

        # An assignment: a T3 Code worker in a new worktree of the project's folder, pointed at the task.
        r = await post(tuff_delivery("agent.assigned", "SIT-4"), "d-3")
        start = [c for c in programs.of("t3") if c["args"][2] == "start"][-1]
        args = start["args"]
        check("tuff claude: an assignment starts a worker", r.status_code == 202 and r.json() == {"status": "worker started"}, r.text)
        check("tuff claude: the worker runs in a new worktree of the project's folder, titled with the handle",
              args[1:5] == ["thread", "start", "/srv/fixture/site", "-"] and args[args.index("--worktree") + 1] == "main"
              and args[args.index("--title") + 1] == "SIT-4", str(args))
        check("tuff claude: the worker is told the handle and nothing people wrote",
              "SIT-4" in start["stdin"] and PAYLOAD_TEXT not in start["stdin"] and start["env"].get("T3CODE_HOME") == "/opt/fixture/t3home"
              and not [k for k in start["env"] if k.startswith("HOOK_RELAY_")])
        await post(tuff_delivery("agent.assigned", "OPS-1"), "d-4")
        args = [c for c in programs.of("t3") if c["args"][2] == "start"][-1]["args"]
        check("tuff claude: a project's own base branch is used", args[3] == "/srv/fixture/ops" and args[args.index("--worktree") + 1] == "trunk", str(args))

        # Anything later on a task that has a worker goes to that worker.
        threads = len(programs.of("t3"))
        runs = len(programs.of("claude"))
        r = await post(tuff_delivery("agent.mentioned", "SIT-4"), "d-5")
        args = programs.of("t3")[-1]["args"]
        check("tuff claude: a mention on a task with a worker is sent to that worker, not answered apart",
              r.json() == {"status": "worker told"} and args[1:3] == ["thread", "send"] and args[3] == claude.workers["SIT-4"]
              and len(programs.of("t3")) == threads + 1 and len(programs.of("claude")) == runs, r.text)
        r = await post(tuff_delivery("agent.assigned", "SIT-4"), "d-6")
        check("tuff claude: a second assignment of the same task starts no second worker",
              r.json() == {"status": "worker told"} and len([c for c in programs.of("t3") if c["args"][2] == "start"]) == 2, r.text)

        # A start whose answer got lost left a thread behind: Tuff's next try adopts it and starts no second worker.
        lost = "mcp:00000000-0000-4000-8000-00000000abcd"
        programs.listed = [{"threadId": "mcp:00000000-0000-4000-8000-00000000aaaa", "title": "SIT-8", "createdAt": "2026-01-01T00:00:00Z"},
                           {"threadId": lost, "title": "SIT-8", "createdAt": datetime.now(UTC).isoformat().replace("+00:00", "Z")},
                           {"threadId": "mcp:00000000-0000-4000-8000-00000000bbbb", "title": "Something else", "createdAt": "x"}]
        starts = len([c for c in programs.of("t3") if c["args"][2] == "start"])
        r = await post(tuff_delivery("agent.assigned", "SIT-8"), "d-lost")
        programs.listed = []
        brief = programs.of("t3")[-1]
        check("tuff claude: an adopted thread is given the brief, in case its start was cut off before it",
              brief["args"][1:4] == ["thread", "send", lost] and "Do the task SIT-8" in brief["stdin"], str(brief["args"]))
        check("tuff claude: a young thread already titled with the task is adopted, an old one is not",
              r.json() == {"status": "worker started"} and claude.workers.get("SIT-8") == lost
              and len([c for c in programs.of("t3") if c["args"][2] == "start"]) == starts, r.text)

        # No folder for the project: a background run says so on the task. A mention in a room: a background answer.
        r = await post(tuff_delivery("agent.assigned", "NEW-9"), "d-7")
        await until(lambda: len(programs.of("claude")) == runs + 1)
        check("tuff claude: an assignment in a project with no folder starts a run that says so",
              r.json() == {"status": "answering"} and "NEW-9" in programs.of("claude")[-1]["args"][2]
              and "no code" in programs.of("claude")[-1]["args"][2], r.text)
        r = await post(tuff_delivery("agent.mentioned", None, "conversation"), "d-8")
        await until(lambda: len(programs.of("claude")) == runs + 2)
        check("tuff claude: a mention in a room is answered in the background", r.status_code == 202 and len(programs.of("claude")) == runs + 2, r.text)
        r = await post(tuff_delivery("agent.assigned", "SIT-5; rm -rf"), "d-9")
        await asyncio.sleep(0.1)
        check("tuff claude: a handle that is no handle never reaches a program",
              r.status_code == 202 and "rm -rf" not in json.dumps([c["args"] for c in programs.calls]) + json.dumps([c["stdin"] for c in programs.calls]))

        # T3 Code failing: 502, the delivery is not noted, and Tuff's next try starts the worker.
        programs.fail_t3 = True
        r = await post(tuff_delivery("agent.assigned", "SIT-7"), "d-10")
        check("tuff claude: T3 Code failing answers 502", r.status_code == 502 and "SIT-7" not in claude.workers, r.text)
        programs.fail_t3 = False
        r = await post(tuff_delivery("agent.assigned", "SIT-7"), "d-10")
        check("tuff claude: the same delivery tried again starts the worker", r.json() == {"status": "worker started"} and "SIT-7" in claude.workers, r.text)

        # A worker whose thread no longer takes messages is replaced by a new one.
        old = claude.workers["SIT-7"]
        real_call = programs.__call__

        async def send_fails(args, cwd, env, stdin, seconds):
            if args[2] == "send":
                programs.calls.append({"args": args, "cwd": cwd, "env": env, "stdin": stdin})
                return 1, ""
            return await real_call(args, cwd, env, stdin, seconds)

        programs.listed = [{"threadId": old, "title": "SIT-7", "createdAt": datetime.now(UTC).isoformat().replace("+00:00", "Z")}]
        claude.run = send_fails
        r = await post(tuff_delivery("agent.mentioned", "SIT-7"), "d-11")
        claude.run = programs
        programs.listed = []
        check("tuff claude: a worker that cannot be told is replaced by a new one, never by itself",
              r.json() == {"status": "worker started"} and claude.workers["SIT-7"] != old, r.text)

    state = json.loads((folder / "state" / "tuff-claude.json").read_text())
    check("tuff claude: the workers and seen deliveries are kept in a file only the owner reads",
          state["workers"].get("SIT-4") == claude.workers["SIT-4"] and "d-3" in state["seen"]
          and oct((folder / "state" / "tuff-claude.json").stat().st_mode)[-3:] == "600")
    again = create_app(Settings.load(env)).state.relay.tuff_claudes["claude"]
    check("tuff claude: a restart remembers each task's worker", again.workers == claude.workers)
    (folder / "state" / "tuff-claude.json").write_text("not json")
    empty = create_app(Settings.load(env)).state.relay.tuff_claudes["claude"]
    check("tuff claude: a state file that cannot be read starts empty, not broken", empty.workers == {} and empty.seen == [])

    for label, toml in (("no claude path", CLAUDE_TOML.replace('claude = "/opt/fixture/claude"\n', "")),
                        ("a project key in small letters", CLAUDE_TOML.replace("SIT =", "sit =")),
                        ("a relative folder", CLAUDE_TOML.replace('"/srv/fixture/site"', '"site"')),
                        ("the same name as a Botons agent", CLAUDE_TOML + '[tuff.agents]\nclaude = "rt_fixture01"\n')):
        bad = tmp / f"tuff-claude-bad-{abs(hash(label))}.toml"
        bad.write_text(toml)
        try:
            create_app(Settings.load({"HOOK_RELAY_CONFIG": str(bad), "HOOK_RELAY_TUFF_SECRET": TUFF_SECRET}))
            refused = False
        except ValueError:
            refused = True
        check(f"tuff claude: settings with {label} are refused", refused)
    text = LOG.text()
    check("tuff claude: the log names the task and the thread, never what people wrote",
          log_has("worker started source=tuff", "task=SIT-4") and PAYLOAD_TEXT not in text and TUFF_SECRET not in text)
    readme = (HERE / "README.md").read_text()
    missing = [n for n in ("[tuff.claude", "POST /tuff/<agent>", "mcp_config") if n not in readme]
    check("README describes Claude as a Tuff agent", not missing, ", ".join(missing))


def changed_files() -> list[str] | None:
    def git(*args, cwd=HERE):
        return subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True, check=True).stdout

    try:
        top = git("rev-parse", "--show-toplevel").strip()
        base = None
        for ref in ("origin/main", "main"):
            with contextlib.suppress(subprocess.CalledProcessError):
                base = git("merge-base", "HEAD", ref).strip()
                break
        if not base:
            return None
        files = git("diff", "--name-only", base).split() + git("ls-files", "--others", "--exclude-standard", cwd=top).split()
        return files
    except (OSError, subprocess.CalledProcessError):
        return None


if __name__ == "__main__":
    setup_logging(LOG)
    asyncio.run(main())
