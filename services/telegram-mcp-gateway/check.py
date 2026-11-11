"""Check the gateway end to end: token, tool list, folder limit, write block.

Usage: .venv/bin/python -I check.py [gateway URL]   (default http://127.0.0.1:8766/mcp)
Reads the token from ~/.config/ovs/secrets.env and never prints it or message text.
"""

import asyncio
import json
import sys
from pathlib import Path

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8766/mcp"
UPSTREAM_URL = "http://127.0.0.1:8765/mcp"  # the shared server, only to pick a chat outside the folders
SECRETS = Path.home() / ".config/ovs/secrets.env"
TOKEN = next(
    line.split("=", 1)[1].strip().strip("\"'")
    for line in SECRETS.read_text().splitlines()
    if line.startswith("TELEGRAM_GATEWAY_TOKEN=")
)
EXPECTED_TOOLS = {
    "get_me", "get_folder", "get_chat", "get_full_chat", "get_history", "list_messages",
    "get_messages", "get_messages_after", "get_message_context", "get_pinned_messages",
    "search_messages", "list_topics", "get_participants", "get_admins", "get_message_link",
    "get_message_reactions", "get_media_info",
}
results = []


def check(name, ok, detail=""):
    results.append(ok)
    print(f"{'PASS' if ok else 'FAIL'}  {name}{'  (' + detail + ')' if detail else ''}")


async def chat_outside(allowed: set[int]) -> int:
    async with streamablehttp_client(UPSTREAM_URL) as (read, write, _):
        async with ClientSession(read, write) as s:
            await s.initialize()
            r = await s.call_tool("list_chats", {"limit": 100})
            return next(c["chat_id"] for c in json.loads(r.content[0].text)["results"] if c["chat_id"] not in allowed)


async def main():
    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "check", "version": "1"}}}
    headers = {"Accept": "application/json, text/event-stream"}
    async with httpx.AsyncClient() as http:
        r = await http.post(URL, json=init, headers=headers)
        check("no token is refused", r.status_code == 401, str(r.status_code))
        r = await http.post(URL, json=init, headers=headers | {"Authorization": "Bearer wrong"})
        check("wrong token is refused", r.status_code == 401, str(r.status_code))

    auth = {"Authorization": f"Bearer {TOKEN}"}
    async with streamablehttp_client(URL, headers=auth) as (read, write, _):
        async with ClientSession(read, write) as s:
            init = await s.initialize()
            check("no resources or prompts exposed", init.capabilities.resources is None and init.capabilities.prompts is None)
            names = {t.name for t in (await s.list_tools()).tools}
            check("tool list is exactly the allowlist", names == EXPECTED_TOOLS,
                  f"extra={sorted(names - EXPECTED_TOOLS)} missing={sorted(EXPECTED_TOOLS - names)}")
            r = await s.call_tool("get_me", {})
            check("get_me works", not r.isError)

            folder_ids = [int(f) for f in init.instructions.split("Allowed folder IDs: ")[1].split(".")[0].split(", ")]
            allowed = set()
            for folder_id in folder_ids:
                r = await s.call_tool("get_folder", {"folder_id": folder_id})
                check(f"get_folder {folder_id} (allowed) works", not r.isError)
                folder = json.loads(r.content[0].text)
                check(f"get_folder {folder_id} hides excluded chats", "excluded_chats" not in folder
                      and "excluded_chats" not in str(r.structuredContent))
                allowed.update(c["id"] for c in folder["included_chats"] + folder["pinned_chats"])
            inside = next(iter(allowed))
            r = await s.call_tool("get_history", {"chat_id": inside, "limit": 1})
            check("get_history on an allowed chat works", not r.isError)
            r = await s.call_tool("get_history", {"chat_id": str(inside), "limit": 1})
            check("allowed chat id as a string works", not r.isError)

            other = next(f for f in range(1, 20) if f not in folder_ids)
            r = await s.call_tool("get_folder", {"folder_id": other})
            check(f"get_folder {other} (not allowed) is refused", r.isError and "Only these folders" in r.content[0].text)
            outside = await chat_outside(allowed)
            # The allowed id spelled in Arabic-Indic digits, or with a doubled minus, is not a number.
            odd = (str(inside).translate(str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩")), "--" + str(abs(inside)))
            for chat in (outside, str(outside), *odd, "ovsw_clark_bot", "me", None):
                args = {"limit": 1} | ({"chat_id": chat} if chat is not None else {})
                r = await s.call_tool("get_history", args)
                # The gateway's own refusal, not an upstream error. A missing chat_id fails its schema check.
                reason = "Input validation error" if chat is None else "not in an allowed folder"
                check(f"get_history chat={chat!r} is refused", r.isError and reason in r.content[0].text)

            # Chat 1 does not exist, so nothing can be sent even if the block failed.
            for tool, args in (
                ("send_message", {"chat_id": 1, "message": "gateway test"}),
                ("reply_to_message", {"chat_id": 1, "message_id": 1, "text": "gateway test"}),
                ("create_forum_topic", {"chat_id": 1, "title": "gateway test"}),
                ("list_chats", {}),
                ("search_global", {"query": "a"}),
                ("export_contacts", {}),
            ):
                r = await s.call_tool(tool, args)
                check(f"{tool} is refused", r.isError and "not available" in r.content[0].text)

    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if all(results) else 1)


asyncio.run(main())
