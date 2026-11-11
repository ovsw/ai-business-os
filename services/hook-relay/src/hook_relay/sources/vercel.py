"""Vercel source: POST /vercel, webhooks of two Vercel teams, each signed with its own secret.

Signature: the x-vercel-signature header, the hex HMAC-SHA1 of the raw body
(https://vercel.com/docs/webhooks/webhooks-api). A Vercel webhook belongs to one team, so two
keys may sign: HOOK_RELAY_VERCEL_SECRET and HOOK_RELAY_VERCEL_SECRET_2. A delivery is verified
when either matches; a key that is not set is skipped; with neither set the source is not
configured. Forwards only deployment.succeeded and deployment.error with target "production" of
a project in the settings' list [vercel] projects, as deployment_succeeded and deployment_error.
Events go to the routine VERCEL.
"""

import hashlib
import hmac

from starlette.requests import Request
from starlette.routing import Route

from . import signed

NAME = "vercel"
ROUTINE = "VERCEL"
SECRETS = ("HOOK_RELAY_VERCEL_SECRET", "HOOK_RELAY_VERCEL_SECRET_2")
KINDS = {"deployment.succeeded": "deployment_succeeded", "deployment.error": "deployment_error"}
TITLES = {"deployment.succeeded": "Production deployment succeeded", "deployment.error": "Production deployment failed"}


def keys(settings) -> list[str]:
    return [k for k in (settings.secret(name) for name in SECRETS) if k]


def configured(settings) -> bool:
    return bool(keys(settings))


def signature_ok(secrets: list[str], body: bytes, header: str) -> bool:
    given = header.strip().encode()
    # Check every key, so the time taken does not tell which one matched.
    matches = [hmac.compare_digest(given, hmac.new(s.encode(), body, hashlib.sha1).hexdigest().encode()) for s in secrets]
    return any(matches)


def event_from(data: dict, projects: set[str]) -> tuple[dict | None, str, str | None]:
    """The outbound event, or None and the reason it is dropped; plus the event id when known."""
    kind = data.get("type")
    payload = signed.obj(data, "payload")
    deployment = signed.obj(payload, "deployment")
    deployment_id = signed.text(deployment.get("id"))
    event_id = f"vercel-{deployment_id}-{kind}" if deployment_id and isinstance(kind, str) else None
    if kind not in KINDS:
        return None, f"event {kind if isinstance(kind, str) else '-'}", event_id
    if payload.get("target") != "production":
        return None, "not a production deployment", event_id
    if signed.obj(payload, "project").get("id") not in projects:
        return None, "project not listed", event_id
    if not event_id:
        return None, "missing deployment id", None
    created = data.get("createdAt")
    host = signed.text(deployment.get("url"))
    return {
        "source": NAME,
        "kind": KINDS[kind],
        "occurred_at": signed.from_epoch(created / 1000 if isinstance(created, int | float) else None) or signed.now(),
        "project_hint": signed.text(deployment.get("name")),
        "title": TITLES[kind],
        "summary": f"deployment {host}" if host else None,
        "url": signed.text(signed.obj(payload, "links").get("deployment")),
        "actor": None,
        "event_id": event_id,
    }, "", event_id


def routes(relay) -> list[Route]:
    projects = set(signed.string_list(relay.settings, NAME, "projects"))

    async def receive(request: Request):
        secrets = keys(relay.settings)
        if not secrets:
            return signed.unauthorized(relay, NAME, "not configured")
        body = await request.body()
        header = request.headers.get("x-vercel-signature")
        if not header:
            return signed.unauthorized(relay, NAME, "missing signature")
        if not signature_ok(secrets, body, header):
            return signed.unauthorized(relay, NAME, "wrong signature")
        data = signed.json_object(body)
        if data is None:
            return signed.answer(relay, NAME, None, "invalid body")
        event, reason, event_id = event_from(data, projects)
        return signed.answer(relay, NAME, event, reason, event_id)

    return [Route("/vercel", receive, methods=["POST"])]
