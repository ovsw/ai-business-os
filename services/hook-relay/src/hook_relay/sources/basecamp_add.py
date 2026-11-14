"""Hand a Basecamp project to the relay: python -I -m hook_relay.sources.basecamp_add <project>.

basecamp-add-project.sh runs it. <project> is a Basecamp project id or any Basecamp link inside
the project. Steps, each skipped when already done, so running it twice is safe:

1. Reads the project's name with the basecamp command (signed in as you).
2. Adds the project to [basecamp] projects in the settings file.
3. If the relay started before the settings file last changed: waits until no event waits in
   its queue (a restart drops waiting events), restarts it and waits until it answers again.
4. Checks that the running relay reports Basecamp as configured, then creates the project's
   webhook in Basecamp with every event type, or brings an existing one with the right URL to
   active with every type. The URL is a secret: it is never printed.
5. Prints the handover message for Lois and copies it to the clipboard.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import tomllib
import urllib.request
from pathlib import Path

from ..settings import DEFAULT_CONFIG, from_environ
from .basecamp import NAME, SECRET, config, path

DIGITS = re.compile(r"[0-9]+")
LINK = re.compile(r"/(?:buckets|projects)/([0-9]+)(?:[/?#]|$)")
HEADER = re.compile(r"\s*\[")
PROJECTS_HEADER = re.compile(r"\s*\[\[\s*basecamp\.projects\s*\]\]")
# Every event type, as Basecamp listed them for CPC-R's all-types webhook on 2026-11-11. New
# webhooks get these: the basecamp command subscribes to none without --types (and refuses), though
# its help says all. An existing webhook missing any of them is updated to these.
ALL_TYPES = (
    "Client::Approval::Response", "Client::Forward", "Client::Reply", "CloudFile", "Comment", "Document",
    "GoogleDocument", "Inbox::Forward", "Kanban::Card", "Kanban::Step", "Message", "Question",
    "Question::Answer", "Schedule::Entry", "Timesheet::Entry", "Todo", "Todolist", "Upload", "Vault",
)
STOPPED = ("inactive", "failed")
CHANGING = ("activating", "deactivating", "reloading", "refreshing")
WAIT_FOR_QUEUE_SECONDS = 30 * 60
WAIT_FOR_START_SECONDS = 60


class Stop(Exception):
    """A step failed: the message says what happened and what to do."""


def project_id(arg: str) -> str:
    """The project id of a Basecamp project id or of a Basecamp link inside the project."""
    arg = arg.strip()
    if DIGITS.fullmatch(arg):
        return arg
    if m := LINK.search(arg):
        return m[1]
    raise Stop(f"not a Basecamp project id or link: {arg!r}")


def _projects(data: dict) -> list:
    return list(data.get("basecamp", {}).get("projects", []))


def _without_projects(data: dict) -> dict:
    data = json.loads(json.dumps(data, default=str))
    data.get("basecamp", {}).pop("projects", None)
    return data


def with_project(text: str, pid: str, name: str) -> str | None:
    """The settings text with the project added to [basecamp] projects; None if it is listed already.

    The entry goes right after the last [[basecamp.projects]] entry (at the end of the file when
    there is none yet). The result is parsed again and must differ from the input by that one
    entry only, or Stop is raised and nothing is written.
    """
    old = tomllib.loads(text)
    if "basecamp" not in old:
        raise Stop("the settings file has no [basecamp] table")
    if any(str(p.get("id")) == pid for p in _projects(old) if isinstance(p, dict)):
        return None
    entry = ["[[basecamp.projects]]", f"id = {pid}", f"name = {json.dumps(name, ensure_ascii=False)}"]
    lines = text.splitlines()
    starts = [i for i, line in enumerate(lines) if PROJECTS_HEADER.match(line)]
    if starts:
        end = next((i for i in range(starts[-1] + 1, len(lines)) if HEADER.match(lines[i])), len(lines))
        # Blank lines and comments just above the next table belong to that table.
        while end > starts[-1] + 1 and (not lines[end - 1].strip() or lines[end - 1].lstrip().startswith("#")):
            end -= 1
        new_lines = lines[:end] + [""] + entry + lines[end:]
    else:
        new_lines = lines + [""] + entry
    new_text = "\n".join(new_lines) + "\n"
    new = tomllib.loads(new_text)
    if _projects(new) != _projects(old) + [{"id": int(pid), "name": name}] or _without_projects(new) != _without_projects(old):
        raise Stop("could not add the project to the settings file safely; nothing was changed")
    return new_text


def write_settings(file: Path, text: str) -> None:
    """Replace the settings file in one step, readable only by you."""
    fd, tmp = tempfile.mkstemp(dir=file.parent, prefix=".hook-relay-", suffix=".toml")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(text)
        os.chmod(tmp, 0o600)
        os.replace(tmp, file)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def basecamp(*args: str, hide: str = "") -> dict | list:
    """Run the basecamp command with --json and return its data; `hide` never appears in a message."""
    run = subprocess.run(["basecamp", *args, "--json"], capture_output=True, text=True)
    if run.returncode != 0:
        said = (run.stderr or run.stdout).strip()
        if hide:
            said = said.replace(hide, "<webhook URL>")
        raise Stop(f"basecamp {args[0]} {args[1]} failed: {said}")
    out = json.loads(run.stdout)
    # An empty list comes back with no "data" at all ({"ok": true, "summary": "0 webhooks"}).
    return out.get("data") if isinstance(out, dict) else out


def health() -> dict | None:
    """The relay's /health, or None when it does not answer."""
    port = os.environ.get("HOOK_RELAY_PORT", "8767")
    token = os.environ.get("HOOK_RELAY_HEALTH_TOKEN", "")
    req = urllib.request.Request(f"http://127.0.0.1:{port}/health", headers={"Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(req, timeout=5) as r:
            return json.load(r)
    except (OSError, ValueError):
        return None


def relay_started() -> float | None:
    """When the relay's process started (Unix time, to 1/100 s), or None when that cannot be read.

    From /proc rather than systemd's ActiveEnterTimestamp, which `systemctl show` gives only to the
    whole second: a settings file written in the same second as the restart would look newer.
    """
    run = subprocess.run(["systemctl", "--user", "show", "-p", "MainPID", "--value", "hook-relay"],
                         capture_output=True, text=True)
    pid = run.stdout.strip()
    if run.returncode != 0 or not DIGITS.fullmatch(pid) or pid == "0":
        return None
    try:
        ticks = int(Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[19])
        boot = next(int(line.split()[1]) for line in Path("/proc/stat").read_text().splitlines()
                    if line.startswith("btime "))
    except (OSError, ValueError, IndexError, StopIteration):
        return None
    return boot + ticks / os.sysconf("SC_CLK_TCK")


def relay_state() -> str:
    """systemd's word for the relay's unit (active, inactive, failed, activating…); "" when it does not answer."""
    run = subprocess.run(["systemctl", "--user", "is-active", "hook-relay"], capture_output=True, text=True)
    return run.stdout.strip()


def relay_active() -> bool:
    """systemd says the relay's unit is running right now."""
    return relay_state() == "active"


def restart_relay() -> None:
    """Restart the relay once its health says nothing waits in its queue, then wait until it answers.

    A running relay is restarted only after an explicit "waiting": 0: a health check that does not
    answer is never taken for an empty queue. Only a relay that systemd says is stopped (inactive or
    failed) is started without that; any other or missing answer from systemd stops the command.
    """
    started = time.monotonic()
    silent = 0
    while (state := relay_state()) not in STOPPED:
        if state in CHANGING:
            h = None
        elif state == "active":
            h = health()
            if h is not None and h.get("waiting") == 0:
                break
        else:
            raise Stop(
                f"systemd did not say whether the relay is running ({state or 'no answer'}), so it was not restarted. "
                "The project is in the settings; run this command again later to finish."
            )
        if time.monotonic() - started > WAIT_FOR_QUEUE_SECONDS:
            raise Stop(
                "for 30 minutes the relay either had events waiting or did not answer, so it was not restarted. "
                "The project is in the settings; run this command again later to finish."
            )
        if h is None:
            silent += 1
            if silent == 1:
                print("  The relay is running but does not answer its health check; trying again…", flush=True)
        else:
            silent = 0
            print(f"  {h.get('waiting')} event(s) waiting in the relay's queue; restarting once they are sent…", flush=True)
        time.sleep(15)
    run = subprocess.run(["systemctl", "--user", "restart", "hook-relay"], capture_output=True, text=True)
    if run.returncode != 0:
        raise Stop(f"could not restart the relay: {run.stderr.strip()}")
    deadline = time.monotonic() + WAIT_FOR_START_SECONDS
    while health() is None:
        if time.monotonic() > deadline:
            raise Stop("the relay did not answer after its restart: see journalctl --user -u hook-relay")
        time.sleep(2)


def ensure_webhook(pid: str, url: str, base: str) -> str:
    """Create the project's webhook, or bring an existing one to active with every type. Returns what was done."""
    hooks = basecamp("webhooks", "list", "--project", pid) or []
    if not isinstance(hooks, list) or not all(isinstance(h, dict) for h in hooks):
        raise Stop("basecamp webhooks list answered something other than a list of webhooks")
    old = [h for h in hooks if h.get("payload_url", "").startswith(f"{base}/basecamp/") and h.get("payload_url") != url]
    for h in old:
        print(f"  Note: webhook {h.get('id')} points at the relay with an old address; delete it: {h.get('app_url')}")
    mine = next((h for h in hooks if h.get("payload_url") == url), None)
    if mine is None:
        basecamp("webhooks", "create", url, "--types", ",".join(ALL_TYPES), "--project", pid, hide=url)
        return "created"
    done = []
    if not mine.get("active"):
        basecamp("webhooks", "update", str(mine["id"]), "--active", "--project", pid, hide=url)
        done.append("turned back on")
    if not set(ALL_TYPES) <= set(mine.get("types") or []):
        basecamp("webhooks", "update", str(mine["id"]), "--types", ",".join(ALL_TYPES), "--project", pid, hide=url)
        done.append("now sends every event type")
    return ", ".join(done) or "already there"


def handover(name: str, pid: str) -> str:
    return (
        f'I\'m handing over the project "{name}" (Basecamp id {pid}). Its Basecamp events now reach your '
        "Hook Basecamp routine. Read it and propose its first gauge update, as your rules say."
    )


def main(argv: list[str]) -> int:
    if len(argv) != 1 or argv[0] in ("-h", "--help"):
        print("Usage: basecamp-add-project.sh <Basecamp project id or a Basecamp link inside the project>")
        return 0 if argv and argv[0] in ("-h", "--help") else 2
    try:
        pid = project_id(argv[0])
        settings = from_environ()
        secret = settings.secret(SECRET)
        if not secret:
            raise Stop(f"{SECRET} is not set in ~/.config/ovs/secrets.env")
        if not settings.public_base_url:
            raise Stop("[relay] public_base_url is not set in the settings file")
        # Not configured(): that also needs a listed project, and this may be the first one.
        if not config(settings).lois_person_id:
            raise Stop("[basecamp] lois_person_id is not set in the settings file: the relay would drop every delivery")

        project = basecamp("projects", "show", pid) or {}
        name = str(project.get("name") or "").strip()
        if not name:
            raise Stop(f"Basecamp returned no name for project {pid}")
        print(f"Project: {name} ({pid})")

        file = Path(os.environ.get("HOOK_RELAY_CONFIG") or DEFAULT_CONFIG).expanduser()
        new_text = with_project(file.read_text(), pid, name)
        if new_text is None:
            print("1. Relay settings: already listed")
        else:
            write_settings(file, new_text)
            print("1. Relay settings: added")
        started = relay_started()
        if relay_active() and health() is not None and started is not None and started >= file.stat().st_mtime:
            print("2. Relay: already running with these settings")
        else:
            print("2. Relay: restarting to load the settings…", flush=True)
            restart_relay()
            print("2. Relay: restarted")

        h = health()
        if h is None or not h.get("sources", {}).get(NAME, {}).get("configured"):
            raise Stop("the running relay does not report Basecamp as configured; no webhook was made. "
                       "See journalctl --user -u hook-relay")

        url = settings.public_url(path(secret, pid))
        print(f"3. Basecamp webhook: {ensure_webhook(pid, url, settings.public_base_url)}")

        message = handover(name, pid)
        print(f"4. Message for Lois{' (on your clipboard)' if copy(message) else ''}; paste it in her Home chat:\n\n{message}")
        return 0
    except Stop as e:
        print(f"Stopped: {e}", file=sys.stderr)
        return 1


def copy(message: str) -> bool:
    """Put the message on the clipboard. wl-copy leaves a child behind that serves the clipboard and
    keeps any output pipe open, so its output goes to /dev/null: a captured pipe never ends and the
    run hung there (2026-11-14)."""
    if not shutil.which("wl-copy"):
        return False
    try:
        run = subprocess.run(["wl-copy"], input=message, text=True, timeout=10,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except subprocess.TimeoutExpired:
        return False
    return run.returncode == 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
