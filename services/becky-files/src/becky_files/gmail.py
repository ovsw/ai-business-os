"""Gmail, read only: search, read one message, fetch one attachment.

Google's own Gmail MCP server gives attachment names, never their contents, and Botons 0.1.1 cannot
sign in to it (issue #258), so the service reads Gmail's REST API itself with a refresh token of
scope gmail.readonly. Nothing here can send, draft, label or delete.
"""

import base64
import html
import re
import time

import httpx

from .settings import Settings


class GmailError(Exception):
    pass


def _headers(payload: dict) -> dict:
    return {h.get("name", "").lower(): h.get("value", "") for h in payload.get("headers", []) or []}


def _walk(part: dict):
    yield part
    for p in part.get("parts", []) or []:
        yield from _walk(p)


def attachments(msg: dict) -> list[dict]:
    out = []
    for p in _walk(msg.get("payload", {}) or {}):
        body = p.get("body", {}) or {}
        # Gmail gives an attachment's bytes by id, or (small ones) in the part itself.
        if p.get("filename") and (body.get("attachmentId") or body.get("data")):
            out.append({"filename": p["filename"], "mimeType": p.get("mimeType", ""), "size": body.get("size", 0),
                        "attachmentId": body.get("attachmentId", ""), "data": body.get("data", "")})
    return out


def _decode(data: str) -> str:
    return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", "replace")


def body_text(msg: dict) -> str:
    plain, rich = [], []
    for p in _walk(msg.get("payload", {}) or {}):
        data = (p.get("body", {}) or {}).get("data")
        if not data or p.get("filename"):
            continue
        if p.get("mimeType") == "text/plain":
            plain.append(_decode(data))
        elif p.get("mimeType") == "text/html":
            rich.append(_decode(data))
    if plain:
        return "\n".join(plain)
    text = re.sub(r"(?is)<(script|style).*?</\1>", " ", "\n".join(rich))
    text = re.sub(r"(?i)<br\s*/?>|</p>|</tr>|</div>", "\n", text)
    text = html.unescape(re.sub(r"<[^>]+>", " ", text))
    return re.sub(r"[ \t]+", " ", re.sub(r"\n\s*\n+", "\n\n", text)).strip()


def summary(msg: dict) -> dict:
    h = _headers(msg.get("payload", {}) or {})
    return {
        "id": msg.get("id"),
        "threadId": msg.get("threadId"),
        "from": h.get("from", ""),
        "to": h.get("to", ""),
        "subject": h.get("subject", ""),
        "date": h.get("date", ""),
        "attachments": [{k: a[k] for k in ("filename", "mimeType", "size")} for a in attachments(msg)],
    }


class Gmail:
    def __init__(self, settings: Settings):
        self.s = settings
        self._token = ""
        self._expires = 0.0

    def _ready(self) -> None:
        if not self.s.gmail_ready:
            raise GmailError("Gmail is not set up on the server (no BECKY_GMAIL_* keys); Ovi runs scripts/becky-wizard.sh")

    async def _access(self, client: httpx.AsyncClient) -> str:
        if self._token and time.time() < self._expires - 60:
            return self._token
        r = await client.post(self.s.google_token_url, data={
            "grant_type": "refresh_token", "refresh_token": self.s.gmail_refresh_token,
            "client_id": self.s.gmail_client_id, "client_secret": self.s.gmail_client_secret})
        if r.status_code != 200:
            err = (r.json().get("error") if r.headers.get("content-type", "").startswith("application/json") else "") or r.status_code
            raise GmailError(f"Google refused the Gmail sign-in ({err}); Ovi signs in again with scripts/becky-wizard.sh (stage Gmail)")
        data = r.json()
        self._token, self._expires = data["access_token"], time.time() + float(data.get("expires_in", 3600))
        return self._token

    async def _get(self, path: str, params: dict | None = None) -> dict:
        self._ready()
        async with httpx.AsyncClient(timeout=60) as client:
            token = await self._access(client)
            r = await client.get(f"{self.s.gmail_api}{path}", params=params, headers={"Authorization": f"Bearer {token}"})
        if r.status_code == 404:
            raise GmailError("Gmail has no such message")
        if r.status_code != 200:
            raise GmailError(f"Gmail answered {r.status_code}: {r.text[:200]}")
        return r.json()

    async def search(self, query: str, limit: int = 10) -> list[dict]:
        limit = max(1, min(int(limit), 25))
        found = await self._get("/messages", {"q": query, "maxResults": limit})
        return [summary(await self._get(f"/messages/{m['id']}", {"format": "full"})) for m in found.get("messages", [])]

    async def read(self, message_id: str, limit: int) -> dict:
        msg = await self._get(f"/messages/{_id(message_id)}", {"format": "full"})
        text = body_text(msg)
        if len(text) > limit:
            text = text[:limit] + f"\n… (cut at {limit} characters)"
        return {**summary(msg), "text": text}

    async def attachment(self, message_id: str, filename: str) -> tuple[str, bytes]:
        """The bytes of the message's attachment with this file name (attachment ids change between reads)."""
        msg = await self._get(f"/messages/{_id(message_id)}", {"format": "full"})
        atts = attachments(msg)
        match = [a for a in atts if a["filename"] == filename]
        if not match:
            names = ", ".join(a["filename"] for a in atts) or "none"
            raise GmailError(f"the message has no attachment named '{filename}' (it has: {names})")
        a = match[0]
        if int(a.get("size") or 0) > self.s.max_file_bytes:
            raise GmailError(f"'{filename}' is larger than {self.s.max_file_bytes} bytes")
        if a["attachmentId"]:
            raw = (await self._get(f"/messages/{_id(message_id)}/attachments/{a['attachmentId']}")).get("data", "")
        else:
            raw = a["data"]
        return a["filename"], base64.urlsafe_b64decode(raw + "=" * (-len(raw) % 4))


def _id(message_id: str) -> str:
    if not re.fullmatch(r"[0-9A-Za-z_-]{6,64}", message_id or ""):
        raise GmailError(f"'{message_id}' is not a Gmail message id")
    return message_id
