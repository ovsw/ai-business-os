"""The MCP server Becky's Boton connects to: a few fixed tools, behind one bearer token.

Every tool works inside the root folder on Proton Drive (settings.root). There is no tool that sends,
drafts, shares, deletes, moves or replaces anything.
"""

import asyncio
import hmac
import logging
import time

from mcp.server.fastmcp import FastMCP
from mcp.server.transport_security import TransportSecuritySettings
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.responses import JSONResponse
from starlette.routing import Mount, Route
from starlette.types import ASGIApp, Receive, Scope, Send

from .chat import Chat
from .drive import Drive, DriveError, check_name, parts
from .gmail import Gmail, GmailError
from .settings import Settings
from .stripe import Stripe, StripeError

log = logging.getLogger("becky-files")
ERRORS = (DriveError, GmailError, StripeError)
# A tool call must answer before Claude Code gives up on it (about a minute): long saves stop and say so.
SAVE_BUDGET_S = 40      # all of one call, listings included
LIST_LIMIT_S = 15       # each listing (Stripe's invoices, the folder)
FIRST_SAVE_S = 15       # the first missing invoice always gets this long, so every call makes progress
REPORTS = "Rapoarte Becky"

INSTRUCTIONS = (
    "Becky's file service. Paths are relative to the folder 'ROVST Export Contabilitate' on Proton Drive, "
    "like 'Octombrie 2026/Facturi Primite/Vercel'. Saves never replace a file that is there; nothing can be deleted."
)


def failed(e: Exception) -> dict:
    return {"ok": False, "error": str(e)}


def build(settings: Settings) -> FastMCP:
    drive, gmail, stripe, chat = Drive(settings), Gmail(settings), Stripe(settings), Chat(settings)
    mcp = FastMCP("becky-files", instructions=INSTRUCTIONS, stateless_http=True, json_response=True,
                  transport_security=TransportSecuritySettings(
                      enable_dns_rebinding_protection=True,
                      allowed_hosts=["127.0.0.1:*", "localhost:*"], allowed_origins=[]))

    @mcp.tool()
    async def drive_list(path: str = "") -> dict:
        """List a folder: its subfolders and files with their sizes. path '' is the root folder."""
        try:
            return {"ok": True, "path": path, "items": [i.as_dict() for i in await drive.items(path, fresh=True)]}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def drive_read(path: str) -> dict:
        """The text of one file: a CSV or text file as it is, a PDF as its text (layout kept)."""
        try:
            return {"ok": True, "path": path, "text": await drive.read_text(path)}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def drive_make_folder(path: str) -> dict:
        """Make a folder, and each missing folder on the way to it. Folders already there are kept."""
        try:
            return {"ok": True, "made": await drive.make_folder(path)}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def drive_copy(source: str, folder: str) -> dict:
        """Copy one file into another folder under the same name. Never replaces a file of that name."""
        try:
            return {"ok": True, "result": await drive.copy(source, folder)}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def gmail_search(query: str, max_results: int = 10) -> dict:
        """Search Gmail (Gmail's search syntax, e.g. 'from:billing@basecamp.com after:2026/09/20 before:2026/10/05').
        Each message: id, from, to, subject, date and its attachments' names and sizes. At most 25."""
        try:
            return {"ok": True, "messages": await gmail.search(query, max_results)}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def gmail_read(message_id: str) -> dict:
        """One message: who, when, subject, its text and its attachments' names."""
        try:
            return {"ok": True, "message": await gmail.read(message_id, settings.max_read_chars)}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def save_gmail_attachment(message_id: str, filename: str, folder: str, save_as: str = "") -> dict:
        """Save one attachment of a Gmail message (by its file name, as gmail_read lists it) into a folder.
        save_as gives it another name. Never replaces a file of that name."""
        try:
            name, data = await gmail.attachment(message_id, filename)
            target = check_name(save_as or name)
            parts(folder)
            return {"ok": True, "file": f"{folder.strip('/')}/{target}", "result": await drive.put(folder, target, data)}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def chat_files() -> dict:
        """The files Ovi gave you in the chat (the message lists them as 'inbox/<name>'), newest first. A ZIP lists
        the files in it as '<zip name>/<path in the ZIP>' (saved under the last part, 'saved_as'): save those one by
        one with save_chat_file, no unpacking needed."""
        try:
            return {"ok": True, "files": chat.files()}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def save_chat_file(name: str, folder: str, save_as: str = "") -> dict:
        """Save a file Ovi gave you in the chat into a folder on Proton Drive. name: as the message or chat_files
        gives it ('inbox/' in front is fine), or '<zip name>/<path in the ZIP>' for one file inside a ZIP, exactly as chat_files lists them.
        save_as gives it another name. Never replaces a file of that name."""
        try:
            got, data = chat.read(name)
            target = check_name(save_as or got)
            parts(folder)
            return {"ok": True, "file": f"{folder.strip('/')}/{target}", "result": await drive.put(folder, target, data)}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def save_stripe_invoices(month: str, folder: str) -> dict:
        """Save the PDF of every finalized Stripe invoice whose invoice date is in month ('2026-10') into folder,
        as 'Invoice <number>.pdf'. Lists each with its client, total and status. Stops after about 40 seconds (what is saved stays saved):
        when 'done' is false, call it again with the same month and folder to save the rest."""
        try:
            deadline = time.monotonic() + SAVE_BUDGET_S
            try:
                invoices = await asyncio.wait_for(stripe.invoices(month), LIST_LIMIT_S)
            except TimeoutError:
                return failed(StripeError(f"Stripe's invoice list took longer than {LIST_LIMIT_S} s; call again"))
            try:  # one listing for all: a saved invoice costs nothing on the next call
                have = {i.name for i in await asyncio.wait_for(drive.items(folder, fresh=True), LIST_LIMIT_S)}
            except DriveError:
                have = set()  # no folder yet
            except TimeoutError:
                return failed(DriveError(f"listing '{folder}' on Proton Drive took longer than {LIST_LIMIT_S} s; call again"))
            done, saved_one = [], False

            async def save(inv: dict, name: str) -> str:
                return await drive.put(folder, name, await stripe.pdf(inv["pdf"]), checked=True)

            for i, inv in enumerate(invoices):
                name = check_name(f"Invoice {inv['number']}.pdf")
                if not inv["pdf"]:
                    result = "no PDF at Stripe"
                elif name in have:
                    result = "already there, left as it is"
                else:
                    left_s = deadline - time.monotonic()
                    try:
                        result = await asyncio.wait_for(save(inv, name), left_s if saved_one else max(left_s, FIRST_SAVE_S))
                        saved_one = True
                    except TimeoutError:
                        left = [x["number"] for x in invoices[i:]
                                if x["pdf"] and f"Invoice {x['number']}.pdf" not in have]
                        return {"ok": True, "month": month, "done": False, "invoices": done, "not_yet": left,
                                "next": "call save_stripe_invoices again with the same month and folder for the rest"}
                done.append({"number": inv["number"], "customer": inv["customer"], "total": inv["total"],
                             "currency": inv["currency"], "status": inv["status"], "file": name, "result": result})
            return {"ok": True, "month": month, "done": True, "invoices": done}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def save_report(name: str, text: str) -> dict:
        """Save your report as a new Markdown file in the folder 'Rapoarte Becky' (at the root, beside the month
        folders, so it is never in what Maria is sent). name like '2026-10_2026-12-04.md'. Never replaces one."""
        try:
            if not name.endswith(".md"):
                raise DriveError("a report's name ends with .md")
            return {"ok": True, "file": f"{REPORTS}/{check_name(name)}",
                    "result": await drive.put(REPORTS, name, text.encode())}
        except ERRORS as e:
            return failed(e)

    @mcp.tool()
    async def save_stripe_reports(month: str, folder: str) -> dict:
        """Make the five Stripe Balance reports of month ('2026-10', time zone Europe/Bucharest) and save the CSVs
        into folder. The itemized activity report carries each payment's invoice number and client.
        Takes a minute or two. Files already there are left as they are."""
        try:
            saved = []
            for name, data in await stripe.reports(month):
                saved.append({"file": name, "result": await drive.put(folder, name, data)})
            return {"ok": True, "month": month, "reports": saved}
        except ERRORS as e:
            return failed(e)

    return mcp


class BearerOnly:
    """Every request but GET /health needs 'Authorization: Bearer <BECKY_FILES_TOKEN>'."""

    def __init__(self, app: ASGIApp, token: str):
        self.app, self.token = app, token.encode()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path") != "/health":
            got = dict(scope.get("headers") or []).get(b"authorization", b"")
            if not hmac.compare_digest(got, b"Bearer " + self.token):
                await JSONResponse({"error": "unauthorized"}, status_code=401)(scope, receive, send)
                return
        await self.app(scope, receive, send)


def create_app(settings: Settings) -> Starlette:
    mcp = build(settings)
    inner = mcp.streamable_http_app()

    async def health(_request):
        return JSONResponse({"ok": True, "gmail": settings.gmail_ready, "stripe": settings.stripe_ready})

    app = Starlette(routes=[Route("/health", health), Mount("/", app=inner)],
                    middleware=[Middleware(BearerOnly, token=settings.token)],
                    lifespan=lambda _app: mcp.session_manager.run())
    return app
