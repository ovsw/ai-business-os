"""Calendar source: one meeting_ended a few minutes after each client meeting ends.

Google's push only says "the calendar changed", never that time passed. So the relay keeps
its own list of upcoming client meetings and a timer over it:

  - POST /calendar/<segment> takes a channel notification (headers only, no body). The
    segment is HOOK_RELAY_CALENDAR_SEGMENT; the header X-Goog-Channel-Token must be
    HOOK_RELAY_CALENDAR_CHANNEL_TOKEN. Then, and once at start, the primary calendar's events
    from now to 14 days ahead are listed and the client meetings stored: id, title, end, link.
  - A client meeting has an attendee whose address or domain is in [calendar] clients, or a
    title that contains one of [calendar] projects. All-day and cancelled events never are.
  - Every tick, a stored meeting whose end plus the delay has passed is read again (so a
    move or a cancel that no notification told yet is seen), then forwarded once and removed.
    After a restart, meetings that ended up to 24 hours back fire once; older ones are dropped.
  - Once a day the notification channel is renewed (a new channel, then the old one stopped).

Nothing of this runs unless [calendar] enabled is true. Every Google call goes through
call_google(), and the time through now(); the checks replace both.
"""

import asyncio
import hmac
import json
import logging
import math
import uuid
from datetime import UTC, datetime, timedelta

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from .. import gws
from ..forward import now_iso
from ..gws import GwsError
from ..settings import seconds

NAME = "calendar"
ROUTINE = "CALENDAR"
SEGMENT = "HOOK_RELAY_CALENDAR_SEGMENT"
TOKEN = "HOOK_RELAY_CALENDAR_CHANNEL_TOKEN"
CALENDAR_ID = "primary"
WINDOW = timedelta(days=14)
CATCH_UP = timedelta(hours=24)
DEFAULT_DELAY_MINUTES = 5.0
DEFAULT_TICK_SECONDS = 30.0
DEFAULT_RENEW_SECONDS = 86400.0
MAX_RENEW_SECONDS = 6 * 86400.0  # a channel is asked to live 7 days
CHANNEL_TTL_SECONDS = 7 * 86400
MEETING = "calendar:meeting:"  # key prefix of stored meetings
# After a failed sync or renewal, try again this soon instead of waiting for the next
# notification or the full renewal interval (Google took the 200; a channel stops at expiry).
RETRY_SECONDS = 60.0

log = logging.getLogger("hook-relay")


def now() -> datetime:
    """The current time, UTC. The checks replace it with a clock they move."""
    return datetime.now(UTC)


async def call_google(settings, args: list[str], params: dict, body: dict | None = None) -> dict:
    """Run gws for Calendar and return its JSON answer. The one way to Google; the checks replace it."""
    return await gws.run(str(options(settings).get("gws_path", "gws")), args, params, body)


# --- Settings -----------------------------------------------------------------------------


def options(settings) -> dict:
    return settings.sources.get(NAME, {})


def strings(settings, key: str) -> list[str]:
    value = options(settings).get(key, [])
    if not isinstance(value, list) or not all(isinstance(v, str) and v.strip() for v in value):
        raise ValueError(f"[calendar] {key} must be a list of non-empty strings")
    return [v.strip() for v in value]


def enabled(settings) -> bool:
    value = options(settings).get("enabled", False)
    if not isinstance(value, bool):
        raise ValueError("[calendar] enabled must be true or false")
    return value


def delay(settings) -> timedelta:
    value = options(settings).get("delay_minutes", DEFAULT_DELAY_MINUTES)
    try:
        minutes = float(value)
    except (TypeError, ValueError):
        minutes = math.nan
    if isinstance(value, bool) or not math.isfinite(minutes) or minutes < 0:
        raise ValueError(f"[calendar] delay_minutes must be a finite number of 0 or more, got {value!r}")
    return timedelta(minutes=minutes)


def check(settings) -> None:
    """Check every [calendar] setting. A bad one raises ValueError, which stops the start."""
    enabled(settings)
    strings(settings, "clients")
    strings(settings, "projects")
    delay(settings)
    seconds(settings, NAME, "tick_seconds", DEFAULT_TICK_SECONDS)
    seconds(settings, NAME, "renew_seconds", DEFAULT_RENEW_SECONDS, MAX_RENEW_SECONDS)


def configured(settings) -> bool:
    """Switched on, with the segment and the channel token."""
    check(settings)
    return enabled(settings) and bool(settings.secret(SEGMENT)) and bool(settings.secret(TOKEN))


# --- Client meetings ----------------------------------------------------------------------


def when(value: dict | None) -> datetime | None:
    """A timed event's start or end as UTC; None for an all-day date."""
    text = (value or {}).get("dateTime")
    if not text:
        return None
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        return None
    return moment.astimezone(UTC) if moment.utcoffset() is not None else moment.replace(tzinfo=UTC)


def iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def match(settings, event: dict) -> str | None:
    """The project name or client domain that makes this a client meeting, or None."""
    if event.get("status") == "cancelled" or when(event.get("start")) is None or when(event.get("end")) is None:
        return None  # cancelled or all-day
    title = str(event.get("summary") or "").lower()
    for project in strings(settings, "projects"):
        if project.lower() in title:
            return project
    clients = {c.lower() for c in strings(settings, "clients")}
    for attendee in event.get("attendees", []):
        address = str(attendee.get("email") or "").lower()
        domain = address.rpartition("@")[2]
        if address in clients or (domain and domain in clients):
            return domain
    return None


def record(event: dict) -> dict:
    """What is stored for a meeting: only its id, title, end and link."""
    return {
        "id": str(event["id"]),
        "title": str(event.get("summary") or ""),
        "end": iso(when(event["end"])),
        "link": str(event.get("htmlLink") or ""),
    }


def stored(state) -> dict[str, dict]:
    return {key.removeprefix(MEETING): json.loads(value) for key, value in state.items(MEETING).items()}


# --- Notifications and sync ---------------------------------------------------------------


def routes(relay) -> list[Route]:
    async def receive(request: Request):
        settings = relay.settings
        segment, given = settings.secret(SEGMENT), request.path_params["segment"]
        if not configured(settings) or not hmac.compare_digest(given.encode(), segment.encode()):
            relay.forwarder.drop(NAME, "wrong path segment" if configured(settings) else "not configured")
            return JSONResponse({"error": "not found"}, status_code=404)
        token = request.headers.get("x-goog-channel-token", "")
        if not hmac.compare_digest(token.encode(), settings.secret(TOKEN).encode()):
            relay.forwarder.drop(NAME, "wrong channel token")
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        log.info("notification source=%s state=%s", NAME, request.headers.get("x-goog-resource-state", "-"))
        relay.spawn(sync_or_retry(relay))
        return JSONResponse({"status": "accepted"})

    return [Route("/calendar/{segment}", receive, methods=["POST"])]


async def sync(relay) -> bool:
    """List the next 14 days and bring the stored client meetings in line with them.

    False when Google could not be read; the stored meetings are then left as they were, and
    the next sync is due (run() retries it).
    """
    settings, state = relay.settings, relay.state
    async with relay.lock(NAME):
        start = now()
        events, page = [], None
        while True:
            params = {
                "calendarId": CALENDAR_ID, "timeMin": iso(start), "timeMax": iso(start + WINDOW),
                "singleEvents": True, "orderBy": "startTime", "maxResults": 250,
            }
            if page:
                params["pageToken"] = page
            try:
                answer = await call_google(settings, ["calendar", "events", "list"], params)
            except GwsError as e:
                log.warning("sync failed source=%s reason=%s", NAME, e)
                return False
            events += answer.get("items", [])
            page = answer.get("nextPageToken")
            if not page:
                break
        seen = set()
        for event in events:
            if not event.get("id"):
                continue
            seen.add(str(event["id"]))
            if match(settings, event):
                state.put(MEETING + str(event["id"]), json.dumps(record(event)))
            else:
                state.delete(MEETING + str(event["id"]))
        # A stored meeting still ahead that the list no longer has was cancelled, moved past the
        # window, is no client meeting any more, or moved earlier and has already ended (the list
        # only has events ending after now). Read it again to know which. One that has ended
        # waits for the timer, which reads it again anyway.
        rechecked = True
        for event_id, meeting in stored(state).items():
            if event_id not in seen and datetime.fromisoformat(meeting["end"]) > start:
                rechecked = await recheck(relay, event_id) and rechecked
        if not rechecked:  # a meeting could not be read again: keep the sync due, so it is retried
            return False
        state.put("calendar:sync_due", "")
        state.put("calendar:last_sync", now_iso())
        log.info("synced source=%s meetings=%d", NAME, len(stored(state)))
        return True


async def recheck(relay, event_id: str) -> bool:
    """A stored meeting the list no longer has: keep it with its new end, or remove it.

    False on a passing read failure: the meeting is kept as it was and the sync must be retried
    (it may have moved earlier and already ended, which the timer would only see at its old end).
    """
    settings, state, key = relay.settings, relay.state, MEETING + event_id
    try:
        event = await call_google(settings, ["calendar", "events", "get"], {"calendarId": CALENDAR_ID, "eventId": event_id})
    except GwsError as e:
        if str(e) in ("404", "410"):
            state.delete(key)
            return True
        log.warning("meeting not read source=%s event_id=%s reason=%s", NAME, event_id, e)
        return False
    if match(settings, event):
        state.put(key, json.dumps(record(event)))  # moved: earlier (maybe ended) or past the window
    else:
        state.delete(key)
    return True


# --- Timer --------------------------------------------------------------------------------


async def tick(relay) -> None:
    """Fire every stored meeting whose end plus the delay has passed."""
    settings, state = relay.settings, relay.state
    async with relay.lock(NAME):
        current, wait = now(), delay(settings)
        for event_id, meeting in sorted(stored(state).items(), key=lambda kv: kv[1]["end"]):
            end = datetime.fromisoformat(meeting["end"])
            if end + wait > current:
                continue
            if end < current - CATCH_UP:
                state.delete(MEETING + event_id)
                relay.forwarder.drop(NAME, "ended too long ago", f"calendar-{event_id}-{meeting['end']}")
                continue
            await fire(relay, event_id, meeting)


async def fire(relay, event_id: str, meeting: dict) -> None:
    """Read the meeting again, then forward it once, or follow its move or cancel."""
    settings, state = relay.settings, relay.state
    key, event_ref = MEETING + event_id, f"calendar-{event_id}-{meeting['end']}"
    try:
        event = await call_google(settings, ["calendar", "events", "get"], {"calendarId": CALENDAR_ID, "eventId": event_id})
    except GwsError as e:
        if str(e) in ("404", "410"):
            state.delete(key)
            relay.forwarder.drop(NAME, "meeting deleted", event_ref)
        else:  # passing: the next tick tries again
            log.warning("meeting not read source=%s event_id=%s reason=%s", NAME, event_ref, e)
        return
    hint = match(settings, event)
    if hint is None:
        state.delete(key)
        relay.forwarder.drop(NAME, "cancelled or not a client meeting", event_ref)
        return
    end = iso(when(event["end"]))
    if end != meeting["end"]:  # moved: wait for its new end
        state.put(key, json.dumps(record(event)))
        log.info("meeting moved source=%s event_id=%s", NAME, event_ref)
        return
    attendees = event.get("attendees", [])
    organizer = event.get("organizer") or {}
    state.delete(key)
    relay.forwarder.submit(
        NAME,
        {
            "source": "calendar",
            "kind": "meeting_ended",
            "occurred_at": end,
            "project_hint": hint,
            "title": str(event.get("summary") or ""),
            "summary": f"Ended {when(event['end']).strftime('%H:%M')} UTC, {len(attendees)} attendees",
            "url": str(event.get("htmlLink") or meeting["link"]),
            "actor": str(organizer.get("displayName") or organizer.get("email") or ""),
            "event_id": f"calendar-{event_id}-{end}",
        },
    )


# --- Channel renewal ----------------------------------------------------------------------


async def renew(relay) -> bool:
    """Open a new notification channel, store its expiry, then stop the old one. False on failure."""
    settings, state = relay.settings, relay.state
    if not settings.public_base_url:
        state.put("calendar:watch_error", f"{now_iso()} public_base_url not set")
        log.warning("channel not renewed source=%s reason=public_base_url not set", NAME)
        return False
    body = {
        "id": str(uuid.uuid4()), "type": "web_hook", "token": settings.secret(TOKEN),
        "address": settings.public_url(f"calendar/{settings.secret(SEGMENT)}"),
        "params": {"ttl": str(CHANNEL_TTL_SECONDS)},
    }
    try:
        answer = await call_google(settings, ["calendar", "events", "watch"], {"calendarId": CALENDAR_ID}, body)
    except GwsError as e:
        state.put("calendar:watch_error", f"{now_iso()} {e}")
        log.warning("channel not renewed source=%s reason=%s", NAME, e)
        return False
    old = state.get("calendar:channel")
    expires = datetime.fromtimestamp(int(answer["expiration"]) / 1000, UTC)
    state.put("calendar:channel", json.dumps({"id": body["id"], "resourceId": answer.get("resourceId", "")}))
    state.put("calendar:watch_expires", iso(expires))
    state.put("calendar:watch_error", "")
    log.info("channel renewed source=%s expires=%s", NAME, iso(expires))
    if old:
        try:
            await call_google(settings, ["calendar", "channels", "stop"], {}, json.loads(old))
        except GwsError as e:  # it ends by itself at its expiry
            log.info("old channel not stopped source=%s reason=%s", NAME, e)
    return True


# --- Background work ----------------------------------------------------------------------


def tasks(relay) -> list:
    return [run(relay)]


async def run(relay) -> None:
    """Sync once at start, then tick; renew the channel at start and every renew_seconds.

    A failed sync (at start or after a notification) is tried again every RETRY_SECONDS until
    it works; a failed renewal too, instead of waiting a full renew_seconds.
    """
    if not configured(relay.settings):
        return
    loop = asyncio.get_running_loop()
    every = seconds(relay.settings, NAME, "tick_seconds", DEFAULT_TICK_SECONDS)
    renew_every = seconds(relay.settings, NAME, "renew_seconds", DEFAULT_RENEW_SECONDS, MAX_RENEW_SECONDS)
    await sync_or_retry(relay)
    next_renewal = next_sync = loop.time()
    while True:
        if relay.state.get("calendar:sync_due") and loop.time() >= next_sync:
            next_sync = loop.time() + RETRY_SECONDS
            await sync_or_retry(relay)
        if loop.time() >= next_renewal:
            ok = await guarded(renew(relay), "renewal")
            next_renewal = loop.time() + (renew_every if ok else min(RETRY_SECONDS, renew_every))
        await guarded(tick(relay), "tick")
        await asyncio.sleep(every)


async def guarded(work, what: str):
    """Await work; its result, or None when it raised (logged)."""
    try:
        return await work
    except Exception:
        log.exception("%s failed source=%s", what, NAME)
        return None


async def sync_or_retry(relay) -> None:
    """Sync; on any failure mark the next sync as due, so run() retries it soon."""
    if not await guarded(sync(relay), "sync"):
        relay.state.put("calendar:sync_due", "1")


def health(relay) -> dict:
    if not enabled(relay.settings):
        return {"watch": "not switched on", "watch_expires": None, "upcoming": 0}
    current = now()
    upcoming = sum(1 for m in stored(relay.state).values() if datetime.fromisoformat(m["end"]) > current)
    expires = relay.state.get("calendar:watch_expires")
    error = relay.state.get("calendar:watch_error") or None
    if error:
        watch = "renewal failed"
    elif not expires:
        watch = "not renewed yet"
    elif datetime.fromisoformat(expires) <= current:
        watch = "expired"
    else:
        watch = "active"
    return {"watch": watch, "watch_expires": expires, "watch_error": error, "upcoming": upcoming,
            "last_sync": relay.state.get("calendar:last_sync")}
