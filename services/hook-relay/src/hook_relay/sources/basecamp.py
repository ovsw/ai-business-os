"""Basecamp source: POST /basecamp/<project_id>/<segment>, one webhook per client project.

Basecamp signs nothing (no signature, no signing secret; webhooks page read 2026-11-10), so
the path is the protection: the segment of a project is the first 32 hex characters of
HMAC-SHA256 over the project id with the key HOOK_RELAY_BASECAMP_SECRET. A wrong segment
answers 404. Any request with the right segment answers 200, dropped or queued, because
Basecamp retries anything else up to 10 times and then deactivates the webhook; the forward
happens later, from the forwarder's queue.

Dropped, with the reason in the log: a project not in the settings' list, a delivery whose
recording.bucket.id is another project, a delivery created by Clark (loop guard: Lois writes
as Clark) unless it is a card event, and kinds ending in one of the dropped endings. Everything
else goes to the routine BASECAMP as the nine-field event.

Clark's card events pass: Claude Code's page skills work as Clark and move cards (Client Review
included), while Lois never touches a card, so a Clark card event is never one of her own
writes. A card assignment change by Clark is still dropped (Ovi, 2026-11-11).

Settings, table [basecamp] of the settings file:
  projects          list of {id, name}: the client projects that may send
  clark_person_id   Basecamp person id of Clark
  dropped_endings   kind endings to drop (default "_subscribers_changed", "_copied")

Bursts: structure events (to-dos, to-do lists, cards, anything moved in) of one project that
wait together are merged into one event of kind "many_changes" (see forward.py). New comments,
messages, files and schedule entries are never merged: each may need its own answer. A comment
moved in is not a new comment: it came along with a to-do or list moved from another project.

The webhook URLs: ./basecamp-urls.sh (python -I -m hook_relay.sources.basecamp_urls).
"""

import hashlib
import hmac
import json
import re
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, datetime

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

NAME = "basecamp"
ROUTINE = "BASECAMP"
SECRET = "HOOK_RELAY_BASECAMP_SECRET"
DEFAULT_DROPPED_ENDINGS = ("_subscribers_changed", "_copied")
DIGITS = re.compile(r"[0-9]+")
# Clark's deliveries with these kinds pass the loop guard (see the module docstring).
CLARK_CARD_PREFIX = "kanban_card_"
CLARK_CARD_DROPPED = ("kanban_card_assignment_changed",)
# Bursts: the kinds that may be merged, and what the merged event is called.
MERGED_PREFIXES = ("todo_", "todolist_", "kanban_")
MERGED_ENDINGS = ("_moved_in",)
BURST_KIND = "many_changes"
PROJECT_URL = re.compile(r"(https://[^/]+/[0-9]+)/buckets/[0-9]+/")


@dataclass(frozen=True)
class Config:
    projects: dict[str, str]  # project id -> name, in the settings' order
    clark_person_id: str
    dropped_endings: tuple[str, ...]


def config(settings) -> Config:
    """The [basecamp] table, checked. A malformed table raises ValueError, which stops the start."""
    table = settings.sources.get(NAME, {})
    projects = {}
    for p in table.get("projects", []):
        if not isinstance(p, dict) or not DIGITS.fullmatch(str(p.get("id", ""))):
            raise ValueError(f"[basecamp] projects: each entry needs a numeric id, got {p!r}")
        projects[str(p["id"])] = str(p.get("name", ""))
    clark = str(table.get("clark_person_id", "")).strip()
    if clark and not DIGITS.fullmatch(clark):
        raise ValueError("[basecamp] clark_person_id must be a number")
    endings = table.get("dropped_endings", DEFAULT_DROPPED_ENDINGS)
    if not isinstance(endings, list | tuple) or not all(isinstance(e, str) and e for e in endings):
        raise ValueError("[basecamp] dropped_endings must be a list of non-empty strings")
    return Config(projects, clark, tuple(endings))


def configured(settings) -> bool:
    """The secret, at least one project and Clark's id (without it there is no loop guard)."""
    c = config(settings)
    return bool(settings.secret(SECRET)) and bool(c.projects) and bool(c.clark_person_id)


def segment(secret: str, project_id: str) -> str:
    return hmac.new(secret.encode(), str(project_id).encode(), hashlib.sha256).hexdigest()[:32]


def path(secret: str, project_id: str) -> str:
    return f"/basecamp/{project_id}/{segment(secret, project_id)}"


def utc_iso(value) -> str | None:
    """Basecamp's created_at as ISO 8601 UTC with Z, or None when it is not a time with an offset."""
    try:
        when = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    if when.utcoffset() is None:
        return None
    return when.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def clark_card_event(kind: str) -> bool:
    """A card event by Clark is Claude Code's page work, never Lois's own write."""
    return kind.startswith(CLARK_CARD_PREFIX) and kind not in CLARK_CARD_DROPPED


def mergeable(event: dict) -> bool:
    """A structure event: re-reading the project tells Lois as much as the event itself."""
    kind = event["kind"]
    return kind != BURST_KIND and (kind.startswith(MERGED_PREFIXES) or kind.endswith(MERGED_ENDINGS))


def merged(events: list[dict]) -> dict:
    """One event for a burst of mergeable events of one project, in the order received."""
    project = events[0]["project_hint"]
    kinds = ", ".join(f"{n} {kind}" for kind, n in Counter(e["kind"] for e in events).most_common())
    actors = {str(e["actor"]) for e in events}
    actor = actors.pop() if len(actors) == 1 else "several people"
    times = sorted(e["occurred_at"] for e in events)
    home = next((m[1] for e in events if (m := PROJECT_URL.match(str(e["url"] or "")))), None)
    return {
        "source": NAME,
        "kind": BURST_KIND,
        "occurred_at": times[-1],
        "project_hint": project,
        "title": f"{len(events)} changes",
        "summary": f"{actor}: {len(events)} changes from {times[0]} to {times[-1]}: {kinds}",
        "url": f"{home}/projects/{project}" if home else None,
        "actor": actor,
        "event_id": f"basecamp-burst-{events[0]['event_id'].removeprefix('basecamp-')}-{len(events)}",
    }


def event(delivery: dict, project_id: str) -> dict:
    """The nine-field outbound event of a checked delivery."""
    recording = delivery["recording"]
    creator = delivery.get("creator") or {}
    actor = creator.get("name") or "someone"
    return {
        "source": NAME,
        "kind": delivery["kind"],
        "occurred_at": utc_iso(delivery["created_at"]),
        "project_hint": project_id,
        "title": recording.get("title"),
        "summary": f"{actor}: {delivery['kind']} on {recording.get('type') or 'item'}",
        "url": recording.get("app_url"),
        "actor": actor,
        "event_id": f"basecamp-{delivery['id']}",
    }


def problem(delivery) -> str | None:
    if not isinstance(delivery, dict):
        return "body is not a JSON object"
    if not DIGITS.fullmatch(str(delivery.get("id", ""))):
        return "missing id"
    if not isinstance(delivery.get("kind"), str) or not delivery["kind"]:
        return "missing kind"
    if utc_iso(delivery.get("created_at")) is None:
        return "created_at is not an ISO 8601 time"
    recording = delivery.get("recording")
    if not isinstance(recording, dict) or not isinstance(recording.get("bucket"), dict):
        return "missing recording.bucket"
    if delivery.get("creator") is not None and not isinstance(delivery["creator"], dict):
        return "creator is not an object"
    return None


def routes(relay) -> list[Route]:
    def ok(status: str, reason: str = "") -> JSONResponse:
        return JSONResponse({"status": status, **({"reason": reason} if reason else {})})

    async def receive(request: Request):
        settings = relay.settings
        secret = settings.secret(SECRET)
        project_id = request.path_params["project_id"]
        given = request.path_params["segment"]
        right = DIGITS.fullmatch(project_id) and secret and hmac.compare_digest(
            given.encode(), segment(secret, project_id).encode()
        )
        if not right:
            relay.forwarder.drop(NAME, "wrong path segment")
            return JSONResponse({"error": "not found"}, status_code=404)
        # From here on every answer is 200: Basecamp must never see a failure because of our filter.
        c = config(settings)
        if project_id not in c.projects:
            relay.forwarder.drop(NAME, "project not listed")
            return ok("dropped", "project not listed")
        try:
            delivery = json.loads(await request.body())
        except ValueError:
            delivery, reason = None, "body is not JSON"
        else:
            reason = problem(delivery)
        if reason:
            relay.forwarder.drop(NAME, f"invalid body: {reason}")
            return ok("dropped", "invalid body")
        event_id = f"basecamp-{delivery['id']}"
        if str(delivery["recording"]["bucket"].get("id")) != project_id:
            relay.forwarder.drop(NAME, "other project", event_id)
            return ok("dropped", "other project")
        if not c.clark_person_id:
            relay.forwarder.drop(NAME, "not configured", event_id)
            return ok("dropped", "not configured")
        if str((delivery.get("creator") or {}).get("id")) == c.clark_person_id and not clark_card_event(delivery["kind"]):
            relay.forwarder.drop(NAME, "loop guard", event_id)
            return ok("dropped", "loop guard")
        if delivery["kind"].endswith(c.dropped_endings):
            relay.forwarder.drop(NAME, f"kind {delivery['kind']}", event_id)
            return ok("dropped", "kind")
        queued, why = relay.forwarder.submit(NAME, event(delivery, project_id))
        return ok("queued") if queued else ok("dropped", why)

    return [Route("/basecamp/{project_id}/{segment}", receive, methods=["POST"])]


def urls(settings) -> list[str]:
    """One line per listed project: id, name, public payload URL (tab-separated)."""
    secret = settings.secret(SECRET)
    if not secret:
        raise SystemExit(f"{SECRET} is not set")
    if not settings.public_base_url:
        raise SystemExit("[relay] public_base_url is not set in the settings file")
    c = config(settings)
    if not c.clark_person_id:
        raise SystemExit("[basecamp] clark_person_id is not set: every delivery would be dropped")
    return [
        f"{pid}\t{name}\t{settings.public_url(path(secret, pid))}" for pid, name in c.projects.items()
    ]

