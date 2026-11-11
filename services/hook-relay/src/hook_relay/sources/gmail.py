"""Gmail source: POST /gmail/<segment> takes the Pub/Sub push of Ovi's mailbox watch.

A push only says "the mailbox changed up to historyId N". The relay answers at once, then,
one push at a time, lists the history since its stored cursor and reads each new message
with metadata only (labels, thread id, From, Subject, Date). It stores ids, labels and
cursors, never a body or a snippet.

  - INBOX and CATEGORY_PERSONAL, not SENT   -> message_received; its thread is remembered
  - SENT in a remembered thread             -> ovi_replied (Ovi answered a client)
  - anything else                           -> dropped, the labels are the reason

Once a day, when the secret HOOK_RELAY_GMAIL_TOPIC is set, users.watch is renewed for that
topic (Google wants it at least every 7 days). Every Google call goes through call_gws(),
which runs the gws CLI; the checks replace it with canned answers.
"""

import asyncio
import base64
import binascii
import contextlib
import hmac
import json
import logging
import os
import signal
from datetime import UTC, datetime
from email.utils import parseaddr, parsedate_to_datetime

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from ..forward import now_iso
from ..settings import seconds

NAME = "gmail"
ROUTINE = "GMAIL"
DEFAULT_RENEW_SECONDS = 86400.0
GWS_TIMEOUT_SECONDS = 60.0
MAX_RENEW_SECONDS = 6 * 86400.0  # Google ends a watch after 7 days
MAX_PUSH_BYTES = 64 * 1024  # a Pub/Sub push envelope is well under 1 KB
# A sync that fails on a passing error is tried again after these waits, without a new push
# (Pub/Sub took the 200 and will not send that notification again).
RETRY_DELAYS = (60.0, 300.0, 900.0)

log = logging.getLogger("hook-relay")


class GwsError(Exception):
    """A gws call failed. The text is the HTTP code or a short reason, never the answer's content."""


def options(settings) -> dict:
    return settings.sources.get(NAME, {})


def renew_seconds(settings) -> float:
    """[gmail] watch_renew_seconds, checked; at most 6 days, so the watch never lapses."""
    return seconds(settings, NAME, "watch_renew_seconds", DEFAULT_RENEW_SECONDS, MAX_RENEW_SECONDS)


def configured(settings) -> bool:
    """The segment is set. A bad [gmail] setting raises ValueError, which stops the start."""
    renew_seconds(settings)
    return bool(settings.secret("HOOK_RELAY_GMAIL_SEGMENT"))


async def read_limited(request: Request, limit: int) -> bytes | None:
    """The request body, or None once it passes `limit` bytes (nothing more is read)."""
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > limit:
            return None
    return bytes(body)


async def call_gws(settings, args: list[str], params: dict, body: dict | None = None) -> dict:
    """Run gws with JSON params (and body) and return its JSON answer. The one way to Google."""
    cmd = [str(options(settings).get("gws_path", "gws")), *args, "--params", json.dumps(params)]
    if body is not None:
        cmd += ["--json", json.dumps(body)]
    try:
        # Its own process group, so a kill reaches anything gws started that holds the pipes too.
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, start_new_session=True
        )
    except OSError as e:
        raise GwsError(f"cannot run gws: {type(e).__name__}") from None
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=GWS_TIMEOUT_SECONDS)
    except (TimeoutError, asyncio.CancelledError) as e:
        # Never leave gws running: kill its whole group, also when the relay stops mid-call. With
        # every writer gone the pipes end at once, so draining them and reaping gws cannot hang.
        with contextlib.suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGKILL)
        await asyncio.shield(proc.communicate())
        if isinstance(e, asyncio.CancelledError):
            raise
        raise GwsError("timeout") from None
    if proc.returncode != 0:
        raise GwsError(error_code(out) or error_code(err) or f"exit {proc.returncode}")
    try:
        return json.loads(out)
    except ValueError:
        raise GwsError("answer is not JSON") from None


def error_code(text: bytes) -> str | None:
    """The code of a Google error answer ({"error": {"code": 404, ...}}), if the text is one."""
    try:
        error = json.loads(text).get("error")
    except (ValueError, AttributeError):
        return None
    if isinstance(error, dict) and error.get("code"):
        return str(error["code"])
    return None


# --- Push ---------------------------------------------------------------------------------


def parse_push(body: bytes) -> tuple[dict | None, str]:
    """The decoded notification ({"emailAddress", "historyId"}) of a Pub/Sub push, or a reason."""
    try:
        data = json.loads(body)["message"]["data"]
        data += "=" * (-len(data) % 4)
        note = json.loads(base64.b64decode(data.replace("-", "+").replace("_", "/"), validate=True))
        history_id = int(note["historyId"])
    except (ValueError, KeyError, TypeError, binascii.Error):
        return None, "not a Gmail push"
    return {"emailAddress": str(note.get("emailAddress") or ""), "historyId": history_id}, ""


def routes(relay) -> list[Route]:
    async def receive(request: Request):
        segment = relay.settings.secret("HOOK_RELAY_GMAIL_SEGMENT")
        given = request.path_params["segment"]
        if not segment or not hmac.compare_digest(given.encode(), segment.encode()):
            relay.forwarder.drop(NAME, "wrong path segment")
            return JSONResponse({"error": "not found"}, status_code=404)
        body = await read_limited(request, MAX_PUSH_BYTES)
        if body is None:
            relay.forwarder.drop(NAME, "invalid body: too large")
            return JSONResponse({"error": "body too large"}, status_code=413)
        note, reason = parse_push(body)
        if note is None:
            relay.forwarder.drop(NAME, f"invalid body: {reason}")
            return JSONResponse({"error": reason}, status_code=400)
        log.info("push source=%s historyId=%d", NAME, note["historyId"])
        relay.spawn(handle_push(relay, note))
        return JSONResponse({"status": "accepted"})

    return [Route("/gmail/{segment}", receive, methods=["POST"])]


async def handle_push(relay, note: dict) -> None:
    """Sync for one push; on a passing failure try again after each of RETRY_DELAYS."""
    for attempt, delay in enumerate((0.0, *RETRY_DELAYS)):
        await asyncio.sleep(delay)
        async with relay.lock(NAME):  # one sync at a time: the cursor is read and moved by one reader
            try:
                done = await sync(relay, note)
            except Exception:
                log.exception("push failed source=%s historyId=%d", NAME, note["historyId"])
                done = False
        if done:
            return
        if attempt < len(RETRY_DELAYS):
            log.info("sync retry source=%s historyId=%d in=%gs", NAME, note["historyId"], RETRY_DELAYS[attempt])
    log.warning("sync given up source=%s historyId=%d; the next push reads it", NAME, note["historyId"])


async def sync(relay, note: dict) -> bool:
    """Read what changed up to the push. False when a passing failure left the cursor where it was."""
    state, settings = relay.state, relay.settings
    if note["emailAddress"]:
        state.put("gmail:email", note["emailAddress"])
    cursor = state.get("gmail:history_id")
    if cursor is None:
        # No watch answer stored a start yet: start here, so old mail never floods Lois.
        state.put("gmail:history_id", str(note["historyId"]))
        log.info("cursor set source=%s historyId=%d", NAME, note["historyId"])
        return True
    if note["historyId"] <= int(cursor):
        log.info("push already read source=%s historyId=%d", NAME, note["historyId"])
        return True
    message_ids, newest = [], int(cursor)
    page = None
    while True:
        params = {"userId": "me", "startHistoryId": cursor, "historyTypes": ["messageAdded"]}
        if page:
            params["pageToken"] = page
        try:
            answer = await call_gws(settings, ["gmail", "users", "history", "list"], params)
        except GwsError as e:
            if str(e) == "404":
                # The cursor is too old for Google (the relay was off for about a week): start again
                # from this push, and keep the gap on the health endpoint for the Daily catch-up.
                # The gap is written first: a stop between the two writes then repeats the reset
                # (same gap) instead of moving the cursor with no gap recorded.
                state.put("gmail:history_gap", f"history before {now_iso()} skipped (cursor {cursor} expired)")
                state.put("gmail:history_id", str(note["historyId"]))
                log.warning("cursor too old source=%s reset to historyId=%d", NAME, note["historyId"])
                return True
            log.warning("history list failed source=%s reason=%s", NAME, e)
            return False
        for record in answer.get("history", []):
            for added in record.get("messagesAdded", []):
                mid = (added.get("message") or {}).get("id")
                if mid and mid not in message_ids:
                    message_ids.append(mid)
        newest = max(newest, int(answer.get("historyId") or 0))
        page = answer.get("nextPageToken")
        if not page:
            break
    for mid in message_ids:
        try:
            message = await call_gws(
                settings,
                ["gmail", "users", "messages", "get"],
                {"userId": "me", "id": mid, "format": "metadata", "metadataHeaders": ["From", "Subject", "Date"]},
            )
        except GwsError as e:
            if str(e) == "404":  # deleted since: it will never be readable
                log.info("dropped source=%s event_id=gmail-%s reason=message deleted", NAME, mid)
                continue
            # Anything else may pass: keep the cursor, so the next push reads these messages again.
            # Messages already submitted are not sent twice (forwarding drops seen event ids).
            log.warning("message get failed source=%s event_id=gmail-%s reason=%s; cursor kept", NAME, mid, e)
            return False
        consider(relay, message)
    state.put("gmail:history_id", str(max(newest, note["historyId"])))
    return True


# --- Filter and event ---------------------------------------------------------------------


def header(message: dict, name: str) -> str:
    for h in (message.get("payload") or {}).get("headers", []):
        if str(h.get("name", "")).lower() == name.lower():
            return str(h.get("value") or "")
    return ""


def consider(relay, message: dict) -> None:
    """Decide what one message is, and submit it or drop it."""
    state = relay.state
    mid, thread = str(message.get("id") or ""), str(message.get("threadId") or "")
    labels = sorted(str(x) for x in message.get("labelIds", []))
    event_id = f"gmail-{mid}"
    name, address = parseaddr(header(message, "From"))
    domain = address.rpartition("@")[2].lower()
    if "SENT" in labels:
        client_domain = state.get(f"gmail:thread:{thread}") if thread else None
        if client_domain is None:
            relay.forwarder.drop(NAME, f"labels {','.join(labels)}; thread not a client's", event_id)
            return
        kind, hint = "ovi_replied", client_domain
    elif "INBOX" in labels and "CATEGORY_PERSONAL" in labels:
        kind, hint = "message_received", domain
        if thread:
            state.put(f"gmail:thread:{thread}", domain)
    else:
        relay.forwarder.drop(NAME, f"labels {','.join(labels) or 'none'}", event_id)
        return
    sender = name or address or "unknown sender"
    email = state.get("gmail:email") or "0"
    relay.forwarder.submit(
        NAME,
        {
            "source": "gmail",
            "kind": kind,
            "occurred_at": occurred_at(message),
            # A reply goes to the thread's client, so its hint is the client's domain, not Ovi's.
            "project_hint": hint,
            "title": header(message, "Subject"),
            "summary": f"From {sender}",
            "url": f"https://mail.google.com/mail/u/{email}/#all/{thread}",
            "actor": sender,
            "event_id": event_id,
        },
    )


def occurred_at(message: dict) -> str:
    try:
        when = datetime.fromtimestamp(int(message["internalDate"]) / 1000, UTC)
    except (KeyError, TypeError, ValueError):
        try:
            when = parsedate_to_datetime(header(message, "Date")).astimezone(UTC)
        except (TypeError, ValueError):
            return now_iso()
    return when.isoformat(timespec="seconds").replace("+00:00", "Z")


# --- Watch renewal ------------------------------------------------------------------------


def tasks(relay) -> list:
    return [renew_loop(relay)]


async def renew_loop(relay) -> None:
    every = renew_seconds(relay.settings)
    while True:
        try:
            await renew(relay)
        except Exception:
            log.exception("watch renewal failed source=%s", NAME)
        await asyncio.sleep(every)


async def renew(relay) -> None:
    topic = relay.settings.secret("HOOK_RELAY_GMAIL_TOPIC")
    if not topic:
        return
    try:
        answer = await call_gws(
            relay.settings,
            ["gmail", "users", "watch"],
            {"userId": "me"},
            # Inbox and sent mail only: a sent reply is how ovi_replied is seen.
            {"topicName": topic, "labelIds": ["INBOX", "SENT"], "labelFilterBehavior": "INCLUDE"},
        )
    except GwsError as e:
        relay.state.put("gmail:watch_error", f"{now_iso()} {e}")
        log.warning("watch renewal failed source=%s reason=%s", NAME, e)
        return
    expires = datetime.fromtimestamp(int(answer["expiration"]) / 1000, UTC)
    relay.state.put("gmail:watch_expires", expires.isoformat(timespec="seconds").replace("+00:00", "Z"))
    relay.state.put("gmail:watch_error", "")
    if relay.state.get("gmail:history_id") is None and answer.get("historyId"):
        relay.state.put("gmail:history_id", str(int(answer["historyId"])))
    log.info("watch renewed source=%s expires=%s", NAME, relay.state.get("gmail:watch_expires"))


def health(relay) -> dict:
    gap = {"history_gap": relay.state.get("gmail:history_gap")}
    if not relay.settings.secret("HOOK_RELAY_GMAIL_TOPIC"):
        return {"watch": "watch not configured", "watch_expires": None, **gap}
    expires = relay.state.get("gmail:watch_expires")
    error = relay.state.get("gmail:watch_error") or None
    if error:
        watch = "renewal failed"
    elif not expires:
        watch = "not renewed yet"
    elif datetime.fromisoformat(expires) <= datetime.now(UTC):
        watch = "expired"  # notifications have stopped
    else:
        watch = "active"
    return {"watch": watch, "watch_expires": expires, "watch_error": error, **gap}
