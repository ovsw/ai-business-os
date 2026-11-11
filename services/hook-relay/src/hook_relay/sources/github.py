"""GitHub source: POST /github, a repository webhook signed with HOOK_RELAY_GITHUB_SECRET.

Signature: the X-Hub-Signature-256 header, "sha256=" and the hex HMAC-SHA256 of the raw body
(https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries).
Forwards only a pull request merged into its repository's default branch, on a repository in
the settings' list [github] repositories, as kind pull_request_merged. Everything else is
dropped: pull requests merged into another branch (a sub-issue run merges dozens into an
integration branch), closed unmerged ones, issues, pushes, checks, comments, other repositories.
Events go to the routine GITHUB.

The event_id is "github-<owner/repo>#<number>-merged", built from the signed body: a pull request
is merged once, so a second webhook on the same repository, GitHub's "Redeliver", or a replayed
body under a new X-GitHub-Delivery header (the header is not signed) all count as the same event.
The delivery id only names dropped deliveries in the log.
"""

import hashlib
import hmac

from starlette.requests import Request
from starlette.routing import Route

from . import signed

NAME = "github"
ROUTINE = "GITHUB"
SECRET = "HOOK_RELAY_GITHUB_SECRET"


def configured(settings) -> bool:
    return bool(settings.secret(SECRET))


def signature_ok(secret: str, body: bytes, header: str) -> bool:
    expected = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(header.strip().encode(), expected.encode())


def event_from(kind: str, payload: dict, repositories: set[str]) -> tuple[dict | None, str]:
    """The outbound event for one delivery, or None and the reason it is dropped."""
    if kind != "pull_request":
        return None, f"event {kind or '-'}"
    pr = signed.obj(payload, "pull_request")
    repo = signed.obj(payload, "repository")
    if payload.get("action") != "closed" or pr.get("merged") is not True:
        return None, "pull request not merged"
    base = signed.obj(pr, "base").get("ref")
    if not base or base != repo.get("default_branch"):
        return None, "merged into a branch that is not the default"
    full_name = repo.get("full_name")
    if not isinstance(full_name, str) or full_name.lower() not in repositories:
        return None, "repository not listed"
    number = pr.get("number")
    if not isinstance(number, int) or isinstance(number, bool):
        return None, "missing pull request number"
    return {
        "source": NAME,
        "kind": "pull_request_merged",
        "occurred_at": signed.from_iso(pr.get("merged_at")) or signed.now(),
        "project_hint": full_name,
        "title": signed.text(pr.get("title")),
        "summary": f"#{number} merged into {base}",
        "url": signed.text(pr.get("html_url")),
        "actor": signed.text(signed.obj(payload, "sender").get("login")),
        "event_id": f"github-{full_name.lower()}#{number}-merged",
    }, ""


def routes(relay) -> list[Route]:
    repositories = {r.lower() for r in signed.string_list(relay.settings, NAME, "repositories")}

    async def receive(request: Request):
        secret = relay.settings.secret(SECRET)
        if not secret:
            return signed.unauthorized(relay, NAME, "not configured")
        body = await request.body()
        header = request.headers.get("x-hub-signature-256")
        if not header:
            return signed.unauthorized(relay, NAME, "missing signature")
        if not signature_ok(secret, body, header):
            return signed.unauthorized(relay, NAME, "wrong signature")
        delivery = request.headers.get("x-github-delivery", "").strip()
        payload = signed.json_object(body)
        if payload is None:
            return signed.answer(relay, NAME, None, "invalid body")
        kind = request.headers.get("x-github-event", "").strip()
        event, reason = event_from(kind, payload, repositories)
        return signed.answer(relay, NAME, event, reason, f"github-delivery-{delivery}" if delivery else None)

    return [Route("/github", receive, methods=["POST"])]
