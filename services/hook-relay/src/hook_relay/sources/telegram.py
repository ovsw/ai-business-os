"""Telegram source: a poller over the read-only Telegram gateway, once a minute.

For each folder in [telegram] folders, the poller reads the folder's chats with get_folder,
then asks get_messages_after for each chat with the last message id it saw. The first time
it sees a chat it stores the newest id and forwards nothing, so history never floods Lois.

  - a message from someone else -> message_received
  - a message Ovi sent ("out")  -> ovi_replied

The event carries no message text. The gateway (TELEGRAM_GATEWAY_TOKEN) is the relay's only
Telegram access; every call goes through call_gateway(), which the checks replace.
"""

import asyncio
import json
import logging
import re
from datetime import UTC, datetime

from ..forward import now_iso
from ..settings import seconds

NAME = "telegram"
ROUTINE = "TELEGRAM"
DEFAULT_GATEWAY = "http://127.0.0.1:8766/mcp"
DEFAULT_POLL_SECONDS = 60.0
PAGE = 50

log = logging.getLogger("hook-relay")


class GatewayError(Exception):
    """A gateway call failed. The text is a short reason, never message content."""


def options(settings) -> dict:
    return settings.sources.get(NAME, {})


def folders(settings) -> list[int]:
    """[telegram] folders, checked: a list of whole numbers. Anything else raises ValueError."""
    value = options(settings).get("folders", [])
    if not isinstance(value, list) or not all(isinstance(f, int) and not isinstance(f, bool) for f in value):
        raise ValueError(f"[telegram] folders must be a list of folder ids (whole numbers), got {value!r}")
    return value


def poll_seconds(settings) -> float:
    return seconds(settings, NAME, "poll_seconds", DEFAULT_POLL_SECONDS)


def configured(settings) -> bool:
    """The gateway key and at least one folder. A bad [telegram] setting raises ValueError, which stops the start."""
    poll_seconds(settings)
    chosen = folders(settings)  # checked even without the key
    return bool(settings.secret("TELEGRAM_GATEWAY_TOKEN")) and bool(chosen)


def routes(relay) -> list:
    return []


async def call_gateway(settings, tool: str, arguments: dict) -> str:
    """Call one tool of the gateway and return its text answer. The one way to Telegram."""
    from mcp import ClientSession
    from mcp.client.streamable_http import streamablehttp_client

    url = str(options(settings).get("gateway_url", DEFAULT_GATEWAY))
    headers = {"Authorization": f"Bearer {settings.secret('TELEGRAM_GATEWAY_TOKEN')}"}
    try:
        async with streamablehttp_client(url, headers=headers) as (read, write, _):
            async with ClientSession(read, write) as session:
                await session.initialize()
                result = await session.call_tool(tool, arguments)
    except Exception as e:
        raise GatewayError(f"{tool}: {type(e).__name__}") from None
    if result.isError or not result.content:
        raise GatewayError(f"{tool}: refused or failed")
    return getattr(result.content[0], "text", "") or ""


async def call_json(settings, tool: str, arguments: dict) -> dict:
    text = await call_gateway(settings, tool, arguments)
    try:
        data = json.loads(text)
    except ValueError:  # telegram-mcp answers its errors as plain text
        raise GatewayError(f"{tool}: answer is not JSON") from None
    if not isinstance(data, dict):
        raise GatewayError(f"{tool}: answer is not an object")
    return data


def tasks(relay) -> list:
    return [poll_loop(relay)]


async def poll_loop(relay) -> None:
    every = poll_seconds(relay.settings)
    while True:
        if configured(relay.settings):
            try:
                await poll(relay)
            except Exception:
                log.exception("poll failed source=%s", NAME)
        await asyncio.sleep(every)


async def poll(relay) -> None:
    settings, state = relay.settings, relay.state
    done: set[int] = set()
    for folder_id in folders(settings):
        try:
            folder = await call_json(settings, "get_folder", {"folder_id": folder_id})
        except GatewayError as e:
            log.warning("folder not read source=%s folder=%d reason=%s", NAME, folder_id, e)
            continue
        for chat in folder.get("included_chats", []) + folder.get("pinned_chats", []):
            chat_id = chat.get("id")
            if not isinstance(chat_id, int) or isinstance(chat_id, bool) or chat_id in done:
                continue  # an unresolved chat comes back as a string id
            done.add(chat_id)
            try:
                await poll_chat(relay, chat_id, str(chat.get("name") or ""))
            except GatewayError as e:
                log.warning("chat not read source=%s chat=%d reason=%s", NAME, chat_id, e)
    state.put("telegram:last_poll", now_iso())


async def poll_chat(relay, chat_id: int, chat_name: str) -> None:
    settings, state = relay.settings, relay.state
    key = f"telegram:last:{chat_id}"
    last = state.get(key)
    if last is None:
        answer = await call_json(settings, "get_messages_after", {"chat_id": chat_id, "limit": 1})
        newest = max((int(m["id"]) for m in answer.get("messages", []) if "id" in m), default=0)
        state.put(key, str(newest))
        log.info("chat first seen source=%s chat=%d last_id=%d", NAME, chat_id, newest)
        return
    last_id = int(last)
    while True:
        answer = await call_json(settings, "get_messages_after", {"chat_id": chat_id, "after_id": last_id, "limit": PAGE})
        messages = sorted(answer.get("messages", []), key=lambda m: int(m.get("id", 0)))
        for message in messages:
            mid = int(message.get("id", 0))
            if mid <= last_id:
                continue
            if not message.get("action"):  # service lines (joins, pins) are not messages
                await submit(relay, chat_id, chat_name, message)
            last_id = mid
            state.put(key, str(last_id))
        if not answer.get("has_more") or not messages:
            break


async def submit(relay, chat_id: int, chat_name: str, message: dict) -> None:
    mid = int(message["id"])
    sender = str(message.get("sender") or "Unknown")
    relay.forwarder.submit(
        NAME,
        {
            "source": "telegram",
            "kind": "ovi_replied" if message.get("out") else "message_received",
            "occurred_at": occurred_at(message.get("date")),
            "project_hint": chat_name,
            "title": chat_name,
            "summary": f"From {sender}",
            "url": await link(relay, chat_id, mid),
            "actor": sender,
            "event_id": f"telegram-{chat_id}-{mid}",
        },
    )


async def link(relay, chat_id: int, message_id: int) -> str:
    """The t.me link of a message; private chats and basic groups have none, so empty."""
    try:
        text = await call_gateway(relay.settings, "get_message_link", {"chat_id": chat_id, "message_id": message_id})
    except GatewayError:
        return ""
    found = re.search(r"^Link: (https://t\.me/\S+)", text, re.MULTILINE)
    return found.group(1) if found else ""


def occurred_at(value) -> str:
    try:
        when = datetime.fromisoformat(str(value))
    except ValueError:
        return now_iso()
    if when.utcoffset() is None:
        return when.isoformat(timespec="seconds") + "Z"
    return when.astimezone(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


def health(relay) -> dict:
    return {"last_poll": relay.state.get("telegram:last_poll")}
