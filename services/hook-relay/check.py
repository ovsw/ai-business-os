"""Check the hook relay: every acceptance check, in-process, no network, no keys.

Usage: cd services/hook-relay && uv sync && .venv/bin/python -I check.py
Starts the relay app and a fake Lois endpoint on 127.0.0.1 (free ports), with made-up
secrets and settings in a temporary folder. Prints one line per check; exits 0 when all pass.
"""

import asyncio
import contextlib
import json
import logging
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx
import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from hook_relay.app import create_app, server_config, setup_logging
from hook_relay.forward import FIELDS
from hook_relay.settings import Settings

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
async def relay(folder: Path, lois_url: str, routine=True, **timings):
    """Start the relay with made-up secrets and a settings file in `folder`."""
    settings = {
        "state_dir": str(folder / "state"),
        "public_base_url": "https://relay.example.test/hooks",
        "forward_gap_seconds": 0.01,
        "retry_first_delay_seconds": 0.05,
        "retry_max_delay_seconds": 0.2,
        "retry_window_seconds": 10,
    } | timings
    lines = ["[relay]"] + [f"{k} = {json.dumps(v)}" for k, v in settings.items()]
    (folder / "hook-relay.toml").write_text("\n".join(lines) + "\n")
    env = {
        "HOOK_RELAY_CONFIG": str(folder / "hook-relay.toml"),
        "HOOK_RELAY_HEALTH_TOKEN": HEALTH_TOKEN,
        "HOOK_RELAY_GENERIC_SEGMENT": SEGMENT,
    }
    if routine:
        env["HOOK_RELAY_TEST_ROUTINE_URL"] = f"{lois_url}/hooks/{ROUTINE_PATH}"
        env["HOOK_RELAY_TEST_ROUTINE_KEY"] = ROUTINE_KEY
    async with serve(create_app(Settings.load(env))) as url:
        async with httpx.AsyncClient(base_url=url) as http:
            yield http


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

    # 8. The log holds no payload text and no key.
    text = LOG.text()
    leaks = [name for name, value in (
        ("routine key", ROUTINE_KEY), ("routine URL", ROUTINE_PATH), ("health token", HEALTH_TOKEN),
        ("path segment", SEGMENT), ("title", TITLE), ("summary", SUMMARY), ("payload text", PAYLOAD_TEXT),
    ) if value in text]
    check("log holds no payload text and no key", not leaks and len(LOG.lines) > 10, ", ".join(leaks) or f"{len(LOG.lines)} lines")

    # 9. Records.
    readme = (HERE / "README.md").read_text() if (HERE / "README.md").is_file() else ""
    needed = ["HOOK_RELAY_HEALTH_TOKEN", "HOOK_RELAY_GENERIC_SEGMENT", "HOOK_RELAY_TEST_ROUTINE_URL",
              "HOOK_RELAY_TEST_ROUTINE_KEY", "public_base_url", "forward_gap_seconds", "retry_window_seconds",
              "check.py", "/health", "/generic/"]
    missing = [n for n in needed if n not in readme]
    check("README names the settings, secrets and the check", not missing, ", ".join(missing))
    services = HERE.parent / "README.md"
    check("services/README.md has the relay's row", services.is_file() and "| `hook-relay/` |" in services.read_text())

    # 10. Nothing outside services/hook-relay/ and services/README.md changes (against main).
    changed = changed_files()
    if changed is None:
        print("SKIP  only relay files changed  (no git checkout with a main branch)")
    else:
        outside = [f for f in changed if not (f.startswith("services/hook-relay/") or f == "services/README.md")]
        check("only relay files changed", not outside, ", ".join(outside))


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
