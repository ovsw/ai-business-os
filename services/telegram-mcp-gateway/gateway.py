"""Read-only, password-protected gateway in front of the shared telegram-mcp server.

For Ovi's Grok Bots. Every request needs `Authorization: Bearer <token>`. Only READ_TOOLS
are listed or callable, and chat tools work only on chats in the allowed Telegram folders.
The gateway is an MCP client of the existing server (http://127.0.0.1:8765/mcp), so it never
opens the Telegram session file.
"""

import contextlib
import hmac
import json
import logging
import os
import re

import uvicorn
from mcp import ClientSession, types
from mcp.client.streamable_http import streamablehttp_client
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

UPSTREAM_URL = os.environ.get("UPSTREAM_URL", "http://127.0.0.1:8765/mcp")
TOKEN = os.environ["GATEWAY_TOKEN"].strip().encode()
if not TOKEN:
    raise SystemExit("GATEWAY_TOKEN is empty. Run new-token.sh.")
FOLDER_IDS = {int(x) for x in os.environ["GATEWAY_FOLDER_IDS"].split(",")}

# Tools that take a chat_id. Each call is checked against the allowed folders.
CHAT_TOOLS = {
    "get_chat",
    "get_full_chat",
    "get_history",
    "list_messages",
    "get_messages",
    "get_messages_after",
    "get_message_context",
    "get_pinned_messages",
    "search_messages",
    "list_topics",
    "get_participants",
    "get_admins",
    "get_message_link",
    "get_message_reactions",
    "get_media_info",
}
# An allowlist: a tool that a later telegram-mcp version adds stays hidden until it is added here.
READ_TOOLS = CHAT_TOOLS | {"get_me", "get_folder"}
# Folder rules that add chats by type. A folder with one of them has no fixed chat list.
RULE_FILTERS = ("contacts", "non_contacts", "groups", "broadcasts", "bots")

log = logging.getLogger("telegram-gateway")


@contextlib.asynccontextmanager
async def upstream():
    async with streamablehttp_client(UPSTREAM_URL) as (read, write, _):
        async with ClientSession(read, write) as session:
            await session.initialize()
            yield session


async def allowed_chat_ids(session: ClientSession) -> set[int]:
    # Read the folders on every call, so a chat Ovi adds or removes counts at once.
    ids: set[int] = set()
    for folder_id in FOLDER_IDS:
        result = await session.call_tool("get_folder", {"folder_id": folder_id})
        if result.isError:
            raise RuntimeError(f"Folder {folder_id} could not be read.")
        folder = json.loads(result.content[0].text)
        # A shared folder (chat list invite) has no filters: its chats are always a fixed list.
        if any(folder.get("filters", {}).get(rule) for rule in RULE_FILTERS):
            raise RuntimeError(f"Folder {folder_id} adds chats by rule, so it has no fixed chat list.")
        ids.update(chat["id"] for chat in folder["included_chats"] + folder["pinned_chats"])
    return ids


def chat_id_of(arguments: dict) -> int | None:
    # Numeric IDs only: a username could name any chat in the account.
    value = arguments.get("chat_id")
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    # ASCII digits only: str.isdigit() would also pass other scripts' digits and "--5".
    if isinstance(value, str) and re.fullmatch(r"-?[0-9]+", value):
        return int(value)
    return None


folder_list = ", ".join(str(f) for f in sorted(FOLDER_IDS))
server = Server(
    "telegram-read-gateway",
    instructions=(
        "Read-only access to Ovi's Telegram. Allowed folder IDs: "
        f"{folder_list}. Call get_folder with one of them to see the allowed chats, then pass a "
        "chat's numeric id as chat_id. Other chats, usernames and write tools are refused."
    ),
)


@server.list_tools()
async def list_tools() -> list[types.Tool]:
    async with upstream() as session:
        tools = (await session.list_tools()).tools
    return [tool for tool in tools if tool.name in READ_TOOLS]


@server.call_tool()
async def call_tool(name: str, arguments: dict) -> types.CallToolResult:
    if name not in READ_TOOLS:
        log.warning("refused tool=%s reason=not-allowed", name)
        raise ValueError(f"Tool {name} is not available through this gateway.")
    if name == "get_folder" and arguments.get("folder_id") not in FOLDER_IDS:
        log.warning("refused tool=get_folder folder=%r", arguments.get("folder_id"))
        raise ValueError(f"Only these folders are allowed: {folder_list}.")
    chat_id = chat_id_of(arguments)
    async with upstream() as session:
        refused = name in CHAT_TOOLS and chat_id not in await allowed_chat_ids(session)
        if not refused:
            if name in CHAT_TOOLS:
                # Forward the id that was checked, not the caller's spelling of it.
                arguments = arguments | {"chat_id": chat_id}
            log.info("call tool=%s chat=%s", name, arguments.get("chat_id", "-"))
            result = await session.call_tool(name, arguments)
    # Raised after the upstream block: inside it, the client's task group hides the message.
    if refused:
        log.warning("refused tool=%s chat=%r", name, arguments.get("chat_id"))
        raise ValueError("This chat is not in an allowed folder. Use get_folder to see the allowed chats.")
    if name == "get_folder" and not result.isError:
        # Excluded chats are outside the allowed set: drop them from the text and the structured copy.
        folder = json.loads(result.content[0].text)
        folder.pop("excluded_chats", None)
        text = json.dumps(folder, indent=2, ensure_ascii=False)
        return types.CallToolResult(content=[types.TextContent(type="text", text=text)], structuredContent={"result": text})
    return result


class RequireToken:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            header = dict(scope["headers"]).get(b"authorization", b"")
            if not hmac.compare_digest(header, b"Bearer " + TOKEN):
                await JSONResponse({"error": "unauthorized"}, status_code=401)(scope, receive, send)
                return
        await self.app(scope, receive, send)


session_manager = StreamableHTTPSessionManager(app=server, stateless=True, json_response=True)


class McpEndpoint:
    async def __call__(self, scope, receive, send):
        await session_manager.handle_request(scope, receive, send)


@contextlib.asynccontextmanager
async def lifespan(_app):
    async with session_manager.run():
        yield


app = RequireToken(Starlette(routes=[Route("/mcp", endpoint=McpEndpoint())], lifespan=lifespan))

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("GATEWAY_PORT", "8766")))
