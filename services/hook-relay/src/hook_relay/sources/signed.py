"""Shared pieces of the signed webhook sources (GitHub, Vercel, Stripe).

Each of those sources verifies a signature over the raw body first. A missing or wrong
signature answers 401 and is logged as dropped. A verified delivery answers 200 at once,
whether its event is dropped by the filter or queued for forwarding.
"""

import json
from datetime import UTC, datetime

from starlette.responses import JSONResponse


def unauthorized(relay, name: str, reason: str) -> JSONResponse:
    relay.forwarder.drop(name, reason)
    return JSONResponse({"error": "unauthorized"}, status_code=401)


def answer(relay, name: str, event: dict | None, reason: str = "", event_id: str | None = None) -> JSONResponse:
    """The 200 answer to a verified delivery: drop it with `reason`, or submit `event`."""
    if event is None:
        relay.forwarder.drop(name, reason, event_id)
        return JSONResponse({"status": "dropped", "reason": reason})
    queued, why = relay.forwarder.submit(name, event)
    return JSONResponse({"status": "queued"} if queued else {"status": "dropped", "reason": why})


def json_object(body: bytes) -> dict | None:
    try:
        data = json.loads(body)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def obj(data, *path) -> dict:
    """The dict at `path` inside `data`, or {} when any step is missing or not a dict."""
    for key in path:
        data = data.get(key) if isinstance(data, dict) else None
    return data if isinstance(data, dict) else {}


def text(value) -> str | None:
    """A string field of the outbound event: strings pass, numbers become strings, the rest None."""
    if isinstance(value, str):
        return value
    if isinstance(value, int | float) and not isinstance(value, bool):
        return str(value)
    return None


def iso_utc(when: datetime) -> str:
    return when.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def from_epoch(seconds) -> str | None:
    if not isinstance(seconds, int | float) or isinstance(seconds, bool):
        return None
    try:
        return iso_utc(datetime.fromtimestamp(seconds, UTC))
    except (OverflowError, OSError, ValueError):
        return None


def from_iso(value) -> str | None:
    """An ISO 8601 time with a zone, as UTC with a Z; None when it is not one."""
    try:
        when = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    return iso_utc(when) if when.tzinfo else None


def now() -> str:
    return iso_utc(datetime.now(UTC))


def string_list(settings, table: str, key: str) -> list[str]:
    """A list of strings from the settings table [table], key `key`; [] when absent.

    Anything else stops the relay from starting, like a bad timing does.
    """
    value = settings.sources.get(table, {}).get(key, [])
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise ValueError(f"[{table}] {key} must be a list of strings")
    return value
