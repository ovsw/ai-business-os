"""Generic source: POST /generic/<segment> with an event already in the outbound shape.

For testing the path to Lois end to end before any real source is on. The segment is the
secret HOOK_RELAY_GENERIC_SEGMENT; without it every request answers 404. Events go to the
routine TEST.
"""

import hmac
import json
from datetime import datetime, timedelta

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from ..forward import FIELDS

NAME = "generic"
ROUTINE = "TEST"


def configured(settings) -> bool:
    return bool(settings.secret("HOOK_RELAY_GENERIC_SEGMENT"))


def problem(event) -> str | None:
    if not isinstance(event, dict):
        return "body is not a JSON object"
    for name in FIELDS:
        if name not in event:
            return f"missing field {name}"
        if event[name] is not None and not isinstance(event[name], str):
            return f"field {name} is not a string"
    if not event["event_id"]:
        return "empty event_id"
    if not is_utc_time(event["occurred_at"]):
        return "field occurred_at is not an ISO 8601 UTC time"
    return None


def is_utc_time(value) -> bool:
    try:
        when = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return False
    return when.utcoffset() == timedelta(0)


def routes(relay) -> list[Route]:
    async def receive(request: Request):
        segment = relay.settings.secret("HOOK_RELAY_GENERIC_SEGMENT")
        given = request.path_params["segment"]
        if not segment or not hmac.compare_digest(given.encode(), segment.encode()):
            relay.forwarder.drop(NAME, "wrong path segment")
            return JSONResponse({"error": "not found"}, status_code=404)
        try:
            event = json.loads(await request.body())
        except ValueError:
            event = None
            reason = "body is not JSON"
        else:
            reason = problem(event)
        if reason:
            relay.forwarder.drop(NAME, f"invalid body: {reason}")
            return JSONResponse({"error": reason}, status_code=400)
        queued, why = relay.forwarder.submit(NAME, event)
        return JSONResponse({"status": "queued"} if queued else {"status": "dropped", "reason": why})

    return [Route("/generic/{segment}", receive, methods=["POST"])]
