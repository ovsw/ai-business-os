"""Check Becky's file service: every check in-process, no network, no keys.

Usage: cd services/becky-files && uv sync && .venv/bin/python -I check.py
Starts the service on 127.0.0.1 with a fake Proton CLI (fake-proton-drive.py over a temporary
folder) and fake Gmail, Google token and Stripe servers, then calls its tools as Botons would, over
MCP with the bearer token. Prints one line per check; exits 0 when all pass. Needs pdftotext.
"""

import asyncio
import base64
import contextlib
import json
import os
import socket
import sys
import tempfile
from pathlib import Path

import httpx
import uvicorn
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from becky_files.app import create_app
from becky_files.settings import from_environ
from becky_files.stripe import month_bounds

HERE = Path(__file__).resolve().parent
TOKEN = "bf-fixture-token-7c1e94a0d2b35f68"
STRIPE_KEY = "rk_fixture_9e2d41"
REFRESH = "rt-fixture-31aa"
ROOT = "/my-files/*Sorted/ROVST Export Contabilitate"
FAILS: list[str] = []


def ok(cond: bool, what: str) -> None:
    print(("ok   " if cond else "FAIL ") + what)
    if not cond:
        FAILS.append(what)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def make_pdf(text: str) -> bytes:
    """A one-page PDF whose text layer is `text`."""
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    out += b"".join(b"%010d 00000 n \n" % off for off in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return bytes(out)


INVOICE_PDF = make_pdf("Vercel Inc. Receipt Amount paid 20.00 USD")
SS_PDF = make_pdf("Invoice SS-0470 Total 6000.00 USD")


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


# ---------------------------------------------------------------- fake Google and Stripe

SEEN: dict[str, list] = {"token": [], "stripe": []}
OCT = month_bounds("2026-10", "Europe/Bucharest")


def message(mid: str) -> dict:
    return {"id": mid, "threadId": "t" + mid, "payload": {
        "mimeType": "multipart/mixed",
        "headers": [{"name": "From", "value": "Vercel <invoice@vercel.com>"}, {"name": "Subject", "value": "Your receipt"},
                    {"name": "Date", "value": "Sun, 12 Oct 2026 09:00:00 +0000"}, {"name": "To", "value": "ovi@example.com"}],
        "parts": [{"mimeType": "text/plain", "body": {"data": b64(b"Thanks for your payment of $20.00.")}},
                  # The id changes on every read, as Gmail's does: the service must go by file name.
                  {"mimeType": "application/pdf", "filename": "Receipt-2931.pdf",
                   "body": {"attachmentId": f"att-{len(SEEN['token'])}-{os.urandom(2).hex()}", "size": len(INVOICE_PDF)}},
                  # A small attachment can come with its bytes in the part, and no id.
                  {"mimeType": "application/pdf", "filename": "Inline-7.pdf",
                   "body": {"data": b64(SS_PDF), "size": len(SS_PDF)}}]}}


async def google_token(request: Request):
    form = await request.form()
    SEEN["token"].append(dict(form))
    if form.get("refresh_token") != REFRESH:
        return JSONResponse({"error": "invalid_grant"}, status_code=400)
    return JSONResponse({"access_token": "at-fixture", "expires_in": 3600})


async def gmail(request: Request):
    if request.headers.get("authorization") != "Bearer at-fixture":
        return JSONResponse({"error": "no"}, status_code=401)
    path = request.path_params["rest"]
    if path == "messages":
        return JSONResponse({"messages": [{"id": "msg001vercel"}]} if "vercel" in request.query_params.get("q", "") else {})
    if path == "messages/msg001vercel":
        return JSONResponse(message("msg001vercel"))
    if path.startswith("messages/msg001vercel/attachments/att-"):
        return JSONResponse({"data": b64(INVOICE_PDF), "size": len(INVOICE_PDF)})
    return JSONResponse({"error": "not found"}, status_code=404)


def invoice(n: int, effective: int | None, status: str) -> dict:
    return {"id": f"in_{n}", "number": f"SS-04{n}", "status": status, "effective_at": effective,
            "customer_name": f"Client {n}", "total": 600000, "currency": "usd",
            "invoice_pdf": f"{STRIPE_BASE}/pdf/in_{n}" if status != "draft" else None}


STRIPE_BASE = ""
RUNS: dict[str, dict] = {}


async def stripe(request: Request):
    if request.path_params["rest"].startswith("pdf/"):  # invoice_pdf links are public, as Stripe's are
        return Response(SS_PDF, media_type="application/pdf")
    if request.headers.get("authorization") != f"Bearer {STRIPE_KEY}":
        return JSONResponse({"error": {"message": "Invalid API Key"}}, status_code=401)
    path = request.path_params["rest"]
    form = dict(await request.form()) if request.method == "POST" else dict(request.query_params)
    SEEN["stripe"].append((request.method, path, form))
    start, end = OCT[0], OCT[1]
    if path == "v1/invoices":
        return JSONResponse({"data": [invoice(70, start + 86400 * 23, "paid"), invoice(69, start + 86400 * 20, "paid"),
                                      invoice(68, start - 86400 * 3, "paid"), invoice(67, None, "draft"),
                                      invoice(66, start + 86400, "void"), invoice(71, end + 10, "open")],
                             "has_more": False})
    if path == "v1/reporting/report_runs":
        rid = f"frr_{len(RUNS)}"
        RUNS[rid] = {"type": form["report_type"], "polls": 0}
        return JSONResponse({"id": rid, "status": "pending"})
    if path.startswith("v1/reporting/report_runs/"):
        run = RUNS[path.rsplit("/", 1)[1]]
        run["polls"] += 1
        if run["polls"] < 2:
            return JSONResponse({"status": "pending"})
        return JSONResponse({"status": "succeeded", "result": {"id": "file_" + run["type"]}})
    if path.startswith("v1/files/") and path.endswith("/contents"):
        return Response(f"report,{path.split('/')[2]}\n".encode(), media_type="text/csv")
    return JSONResponse({"error": {"message": "unknown"}}, status_code=404)


fake = Starlette(routes=[Route("/token", google_token, methods=["POST"]),
                         Route("/gmail/{rest:path}", gmail),
                         Route("/stripe/{rest:path}", stripe, methods=["GET", "POST"])])


@contextlib.asynccontextmanager
async def serve(app, port: int):
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning", lifespan="on"))
    task = asyncio.create_task(server.serve())
    try:
        for _ in range(500):  # 10 s
            if server.started:
                break
            if task.done():
                task.result()  # its error
                raise RuntimeError(f"the test server on port {port} stopped before it started")
            await asyncio.sleep(0.02)
        else:
            raise RuntimeError(f"the test server on port {port} did not start within 10 s")
        yield
    finally:
        server.should_exit = True
        await task


async def call(url: str, tool: str, **args) -> dict:
    async with streamablehttp_client(url, headers={"Authorization": f"Bearer {TOKEN}"}) as (r, w, _):
        async with ClientSession(r, w) as s:
            await s.initialize()
            res = await s.call_tool(tool, args)
            return res.structuredContent or json.loads(res.content[0].text)


async def tools(url: str) -> list[str]:
    async with streamablehttp_client(url, headers={"Authorization": f"Bearer {TOKEN}"}) as (r, w, _):
        async with ClientSession(r, w) as s:
            await s.initialize()
            return [t.name for t in (await s.list_tools()).tools]


async def main() -> int:
    global STRIPE_BASE
    import logging
    logging.disable(logging.WARNING)
    tmp = Path(tempfile.mkdtemp(prefix="becky-check-"))
    drive_dir = tmp / "drive"
    real = drive_dir / "*Sorted" / "ROVST Export Contabilitate"
    (real / "Octombrie 2026" / "Lista Tranzactii").mkdir(parents=True)
    (real / "Octombrie 2026" / "Lista Tranzactii" / "BT oct.csv").write_text("Transaction date,Value date,Description\n2026-10-12,2026-10-12,VERCEL valoare tranzactie: 20.00 USD\n")
    (real / "Octombrie 2026" / "Stripe").mkdir()
    (real / "Octombrie 2026" / "Stripe" / "Stripe Tax Invoice GUP6VM0E-2026-10.pdf").write_bytes(make_pdf("Tax invoice Stripe fees"))
    inbox = tmp / "chat-inbox"
    inbox.mkdir()
    import io, zipfile
    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, "w") as z:
        z.writestr("RO29BTRL_2026-11.pdf", make_pdf("Extras de cont RON noiembrie"))
        z.writestr("RO29BTRL_2026-11.csv", "Lista de tranzactii\nVERCEL valoare tranzactie: 20.00 USD\n")
        z.writestr("__MACOSX/._RO29BTRL_2026-11.pdf", b"junk")
        z.writestr("RON/statement.csv ", "ron")
        z.writestr("EUR/statement.csv ", "eur")
    (inbox / "2026-12-07-Statements_PDF.ZIP").write_bytes(zbuf.getvalue())
    (inbox / "2026-12-07-Relume invoice.pdf").write_bytes(INVOICE_PDF)
    (inbox / ".2026-12-07-upload.part").write_bytes(b"half")
    (drive_dir / "Other").mkdir()
    (drive_dir / "Other" / "secret.txt").write_text("outside the root")
    log = tmp / "cli.log"
    fport, sport = free_port(), free_port()
    STRIPE_BASE = f"http://127.0.0.1:{fport}/stripe"
    env = {"BECKY_FILES_TOKEN": TOKEN, "BECKY_PROTON_DRIVE": str(HERE / "fake-proton-drive.py"),
           "PATH": os.environ.get("PATH", "/usr/bin:/bin"), "BECKY_GMAIL_CLIENT_ID": "cid", "BECKY_GMAIL_CLIENT_SECRET": "csec",
           "BECKY_GMAIL_REFRESH_TOKEN": REFRESH, "BECKY_STRIPE_KEY": STRIPE_KEY,
           "BECKY_GMAIL_API": f"http://127.0.0.1:{fport}/gmail", "BECKY_GOOGLE_TOKEN_URL": f"http://127.0.0.1:{fport}/token",
           "BECKY_STRIPE_API": STRIPE_BASE, "BECKY_STRIPE_FILES": STRIPE_BASE, "BECKY_CHAT_INBOX": str(inbox)}
    os.environ.update({"FAKE_DRIVE": str(drive_dir), "FAKE_DRIVE_LOG": str(log)})
    settings = from_environ(env)
    # The fake CLI reads FAKE_DRIVE from its environment; the service passes only the keys it keeps.
    settings = settings.__class__(**{**settings.__dict__, "proton_env": {**settings.proton_env, "FAKE_DRIVE": str(drive_dir), "FAKE_DRIVE_LOG": str(log)}})
    url = f"http://127.0.0.1:{sport}/mcp"
    async with serve(fake, fport), serve(create_app(settings), sport):
        async with httpx.AsyncClient() as c:
            r = await c.post(url, json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
            ok(r.status_code == 401, "a call without the token is refused (401)")
            r = await c.post(url, headers={"Authorization": "Bearer wrong-token-0000000000000"}, json={})
            ok(r.status_code == 401, "a call with a wrong token is refused (401)")
            r = await c.get(f"http://127.0.0.1:{sport}/health")
            ok(r.status_code == 200 and r.json() == {"ok": True, "gmail": True, "stripe": True}, "/health answers without the token, says only what is set up")

        names = await tools(url)
        ok(set(names) == {"drive_list", "drive_read", "drive_make_folder", "drive_copy", "gmail_search", "gmail_read",
                          "save_gmail_attachment", "save_stripe_invoices", "save_stripe_reports", "save_report",
                          "chat_files", "save_chat_file"},
           "exactly the twelve tools; none sends, shares, deletes or moves")

        res = await call(url, "drive_list", path="")
        ok(res["ok"] and [i["name"] for i in res["items"]] == ["Octombrie 2026"], "drive_list of the root shows only the root's own folders")
        for bad in ["..", "../Other", "/my-files/Other", "Octombrie 2026/../../../Other", "~/x"]:
            res = await call(url, "drive_list", path=bad)
            ok(not res["ok"] and "not" in res["error"], f"a path that leaves the root is refused: {bad!r}")

        res = await call(url, "drive_make_folder", path="Test Becky/Octombrie 2026/Facturi Primite/Vercel")
        ok(res["ok"] and len(res["made"]) == 4 and (real / "Test Becky/Octombrie 2026/Facturi Primite/Vercel").is_dir(), "drive_make_folder makes each missing folder")
        res = await call(url, "drive_make_folder", path="Test Becky/Octombrie 2026/Facturi Primite/Vercel")
        ok(res["ok"] and res["made"] == [], "drive_make_folder again changes nothing")

        res = await call(url, "drive_read", path="Octombrie 2026/Lista Tranzactii/BT oct.csv")
        ok(res["ok"] and "VERCEL valoare tranzactie: 20.00 USD" in res["text"], "drive_read gives a CSV's text")
        res = await call(url, "drive_read", path="Octombrie 2026/Stripe/Stripe Tax Invoice GUP6VM0E-2026-10.pdf")
        ok(res["ok"] and "Tax invoice Stripe fees" in res["text"], "drive_read gives a PDF's text")

        res = await call(url, "gmail_search", query="from:vercel after:2026/10/01 before:2026/10/20")
        m = res["messages"][0] if res.get("ok") and res["messages"] else {}
        ok(m.get("subject") == "Your receipt" and m["attachments"][0]["filename"] == "Receipt-2931.pdf", "gmail_search lists messages with their attachments")
        res = await call(url, "gmail_read", message_id="msg001vercel")
        ok(res["ok"] and "payment of $20.00" in res["message"]["text"], "gmail_read gives the message's text")
        res = await call(url, "save_gmail_attachment", message_id="msg001vercel", filename="Receipt-2931.pdf",
                         folder="Test Becky/Octombrie 2026/Facturi Primite/Vercel")
        saved = real / "Test Becky/Octombrie 2026/Facturi Primite/Vercel/Receipt-2931.pdf"
        ok(res["ok"] and res["result"] == "saved" and saved.read_bytes() == INVOICE_PDF, "save_gmail_attachment saves the PDF into the folder")
        saved.write_bytes(b"Ovi's own copy")
        res = await call(url, "save_gmail_attachment", message_id="msg001vercel", filename="Receipt-2931.pdf",
                         folder="Test Becky/Octombrie 2026/Facturi Primite/Vercel")
        ok(res["ok"] and "already there" in res["result"] and saved.read_bytes() == b"Ovi's own copy", "a save never replaces a file of that name")
        res = await call(url, "save_gmail_attachment", message_id="msg001vercel", filename="nope.pdf", folder="Test Becky")
        ok(not res["ok"] and "Receipt-2931.pdf" in res["error"], "a wrong attachment name is refused, with the names it has")
        res = await call(url, "save_gmail_attachment", message_id="msg001vercel", filename="Receipt-2931.pdf", folder="../Other")
        ok(not res["ok"] and not (drive_dir / "Other" / "Receipt-2931.pdf").exists(), "a save outside the root is refused")
        res = await call(url, "save_gmail_attachment", message_id="msg001vercel", filename="Receipt-2931.pdf",
                         folder="Test Becky", save_as="../x.pdf")
        ok(not res["ok"], "save_as cannot hold a path")
        res = await call(url, "save_gmail_attachment", message_id="msg001vercel", filename="Inline-7.pdf",
                         folder="Test Becky/Octombrie 2026/Facturi Primite/Vercel")
        inline = real / "Test Becky/Octombrie 2026/Facturi Primite/Vercel/Inline-7.pdf"
        ok(res["ok"] and inline.read_bytes() == SS_PDF, "an attachment whose bytes are in the message itself is saved too")
        ok(len(SEEN["token"]) == 1 and SEEN["token"][0]["grant_type"] == "refresh_token", "Google's token is fetched once and reused")

        res = await call(url, "save_stripe_invoices", month="2026-10", folder="Test Becky/Octombrie 2026/Facturi Emise")
        got = sorted(i["number"] for i in res.get("invoices", []))
        files = sorted(p.name for p in (real / "Test Becky/Octombrie 2026/Facturi Emise").iterdir())
        ok(res["ok"] and got == ["SS-0469", "SS-0470"] and files == ["Invoice SS-0469.pdf", "Invoice SS-0470.pdf"],
           "save_stripe_invoices keeps only finalized invoices dated in the month")
        ok(res["done"] is True, "save_stripe_invoices says when it has saved them all")
        import becky_files.app as app_module
        before = app_module.SAVE_BUDGET_S, app_module.FIRST_SAVE_S
        app_module.SAVE_BUDGET_S, app_module.FIRST_SAVE_S = -1, 0.0001
        res = await call(url, "save_stripe_invoices", month="2026-10", folder="Test Becky/Budget")
        app_module.SAVE_BUDGET_S, app_module.FIRST_SAVE_S = before
        ok(res["ok"] and res["done"] is False and res["not_yet"] == ["SS-0469", "SS-0470"] and "again" in res["next"],
           "a long save stops in time and says what is left and to call it again")
        (real / "Test Becky/Budget").mkdir(parents=True, exist_ok=True)
        (real / "Test Becky/Budget/Invoice SS-0469.pdf").write_bytes(b"saved by the call before")
        res = await call(url, "save_stripe_invoices", month="2026-10", folder="Test Becky/Budget")
        got = {i["number"]: i["result"] for i in res.get("invoices", [])}
        ok(res["done"] and "already there" in got.get("SS-0469", "") and got.get("SS-0470") == "saved"
           and (real / "Test Becky/Budget/Invoice SS-0469.pdf").read_bytes() == b"saved by the call before",
           "the next call goes on from what is saved, and never replaces it")
        app_module.SAVE_BUDGET_S = -1
        res = await call(url, "save_stripe_invoices", month="2026-10", folder="Test Becky/Progress")
        app_module.SAVE_BUDGET_S = before[0]
        ok(res["ok"] and res["done"] is False and [i["number"] for i in res["invoices"] if i["result"] == "saved"] == ["SS-0469"]
           and res["not_yet"] == ["SS-0470"], "a call with no time left still saves one invoice, so calls always make progress")
        res = await call(url, "save_report", name="2026-10_2026-12-04.md", text="# Octombrie 2026\nAll there.")
        rep = real / "Rapoarte Becky" / "2026-10_2026-12-04.md"
        ok(res["ok"] and res["result"] == "saved" and rep.read_text() == "# Octombrie 2026\nAll there.", "save_report saves the report beside the month folders")
        res = await call(url, "save_report", name="2026-10_2026-12-04.md", text="other")
        ok(res["ok"] and "already there" in res["result"] and rep.read_text().startswith("# Octombrie"), "a report is never replaced")
        res = await call(url, "save_report", name="../x.md", text="x")
        ok(not res["ok"], "a report's name cannot hold a path")
        listed = [f for (m_, p, f) in SEEN["stripe"] if p == "v1/invoices"]
        ok(listed and not any(k.startswith("created") for f in listed for k in f),
           "invoices are not limited by when they were made, only by their invoice date")

        res = await call(url, "save_stripe_reports", month="2026-10", folder="Test Becky/Octombrie 2026/Stripe")
        files = sorted(p.name for p in (real / "Test Becky/Octombrie 2026/Stripe").iterdir())
        runs = [f for (m_, p, f) in SEEN["stripe"] if p == "v1/reporting/report_runs"]
        itemized = next((f for f in runs if f["report_type"] == "balance_change_from_activity.itemized.3"), {})
        ok(res["ok"] and len(files) == 5 and all(f.endswith("_2026-10-01_to_2026-10-31_Europe-Bucharest.csv") for f in files),
           "save_stripe_reports saves the five reports, named by Stripe's pattern")
        ok(all(f["parameters[timezone]"] == "Europe/Bucharest" and f["parameters[interval_start]"] == str(OCT[0]) for f in runs)
           and "invoice_number" in itemized.values() and "customer_name" in itemized.values(),
           "the reports cover October in Bucharest time; the itemized one adds invoice number and client")
        ok(all(m_ in ("GET", "POST") and (m_ == "GET" or p == "v1/reporting/report_runs") for (m_, p, _f) in SEEN["stripe"]),
           "the only thing ever sent to Stripe is a report run")

        res = await call(url, "chat_files")
        names_ = [f["name"] for f in res.get("files", [])]
        zipped = next((f for f in res.get("files", []) if f["name"].endswith(".ZIP")), {})
        ok(res["ok"] and sorted(names_) == ["2026-12-07-Relume invoice.pdf", "2026-12-07-Statements_PDF.ZIP"],
           "chat_files lists the chat files, not the hidden one still being written")
        ok([c["name"] for c in zipped.get("contains", [])] == ["2026-12-07-Statements_PDF.ZIP/RO29BTRL_2026-11.pdf",
                                                               "2026-12-07-Statements_PDF.ZIP/RO29BTRL_2026-11.csv",
                                                               "2026-12-07-Statements_PDF.ZIP/RON/statement.csv ",
                                                               "2026-12-07-Statements_PDF.ZIP/EUR/statement.csv "],
           "a ZIP lists the files inside it by their path in it, exactly, without the Mac's leftovers")
        for acct in ("RON", "EUR"):
            res = await call(url, "save_chat_file", name=f"2026-12-07-Statements_PDF.ZIP/{acct}/statement.csv ",
                             folder=f"Test Becky/Same names/{acct}")
            ok(res["ok"] and (real / f"Test Becky/Same names/{acct}/statement.csv").read_text() == acct.lower(),
               f"two files of one name in a ZIP are told apart by their path ({acct})")
        res = await call(url, "save_chat_file", name="inbox/2026-12-07-Statements_PDF.ZIP/RO29BTRL_2026-11.pdf",
                         folder="Test Becky/Noiembrie 2026/Extrase Cont")
        stmt = real / "Test Becky/Noiembrie 2026/Extrase Cont/RO29BTRL_2026-11.pdf"
        ok(res["ok"] and res["result"] == "saved" and stmt.is_file(), "save_chat_file saves one file from inside a ZIP into a folder it makes")
        res = await call(url, "drive_read", path="Test Becky/Noiembrie 2026/Extrase Cont/RO29BTRL_2026-11.pdf")
        ok(res["ok"] and "Extras de cont RON" in res["text"], "the saved statement reads back as the same PDF")
        res = await call(url, "save_chat_file", name="2026-12-07-Statements_PDF.ZIP/RO29BTRL_2026-11.csv",
                         folder="Test Becky/Noiembrie 2026/Lista Tranzactii")
        ok(res["ok"] and (real / "Test Becky/Noiembrie 2026/Lista Tranzactii/RO29BTRL_2026-11.csv").read_text().startswith("Lista de tranzactii"),
           "the transactions CSV from the same ZIP goes into its own folder")
        res = await call(url, "save_chat_file", name="2026-12-07-Relume invoice.pdf",
                         folder="Test Becky/Noiembrie 2026/Facturi Primite/Relume", save_as="Relume 2026-11.pdf")
        ok(res["ok"] and (real / "Test Becky/Noiembrie 2026/Facturi Primite/Relume/Relume 2026-11.pdf").read_bytes() == INVOICE_PDF,
           "a plain chat file is saved, under another name when asked")
        stmt.write_bytes(b"Ovi's own copy")
        res = await call(url, "save_chat_file", name="2026-12-07-Statements_PDF.ZIP/RO29BTRL_2026-11.pdf",
                         folder="Test Becky/Noiembrie 2026/Extrase Cont")
        ok(res["ok"] and "already there" in res["result"] and stmt.read_bytes() == b"Ovi's own copy", "save_chat_file never replaces")
        for bad in ["../secret.txt", "/etc/passwd", ".2026-12-07-upload.part", "nope.pdf",
                    "2026-12-07-Relume invoice.pdf/x", "2026-12-07-Statements_PDF.ZIP/../../x"]:
            res = await call(url, "save_chat_file", name=bad, folder="Test Becky")
            ok(not res["ok"], f"a chat file name that is not one is refused: {bad!r}")
        res = await call(url, "save_chat_file", name="nope.pdf", folder="Test Becky")
        ok("2026-12-07-Relume invoice.pdf" in res.get("error", ""), "a wrong chat file name is answered with the names there are")

        res = await call(url, "drive_copy", source="Octombrie 2026/Stripe/Stripe Tax Invoice GUP6VM0E-2026-10.pdf",
                         folder="Test Becky/Octombrie 2026/Facturi Primite/Stripe")
        ok(res["ok"] and (real / "Test Becky/Octombrie 2026/Facturi Primite/Stripe/Stripe Tax Invoice GUP6VM0E-2026-10.pdf").is_file(), "drive_copy copies a file into a folder it makes")
        res = await call(url, "drive_copy", source="Octombrie 2026/Stripe/Stripe Tax Invoice GUP6VM0E-2026-10.pdf",
                         folder="Test Becky/Octombrie 2026/Facturi Primite/Stripe")
        ok(res["ok"] and "already there" in res["result"], "drive_copy never replaces")

        used = {tuple(json.loads(line)[:2]) for line in log.read_text().splitlines()}
        ok(used <= {("filesystem", "list"), ("filesystem", "create-folder"), ("filesystem", "upload"),
                    ("filesystem", "download"), ("filesystem", "copy")}, "the Proton CLI is only ever asked to list, make folders, upload, download and copy")
        ok(all("--json" in json.loads(line) for line in log.read_text().splitlines()), "every Proton CLI call is non-interactive (--json)")
        ok(all(json.loads(line)[2].startswith(ROOT) for line in log.read_text().splitlines()
               if json.loads(line)[1] != "upload"), "every Proton path the service names is under the root")

        os.environ["FAKE_DRIVE_SIGNED_OUT"] = "1"
        settings.proton_env["FAKE_DRIVE_SIGNED_OUT"] = "1"  # type: ignore[index]
        res = await call(url, "drive_list", path="")
        ok(not res["ok"] and "becky-wizard.sh" in res["error"], "a lapsed Proton sign-in says how to sign in again")

    bare = from_environ({"BECKY_FILES_TOKEN": TOKEN})
    port = free_port()
    async with serve(create_app(bare), port):
        res = await call(f"http://127.0.0.1:{port}/mcp", "gmail_search", query="x")
        ok(not res["ok"] and "not set up" in res["error"], "without Gmail keys the Gmail tools say Gmail is not set up")
        res = await call(f"http://127.0.0.1:{port}/mcp", "save_stripe_reports", month="2026-10", folder="x")
        ok(not res["ok"] and "not set up" in res["error"], "without the Stripe key the Stripe tools say Stripe is not set up")
    try:
        from_environ({"BECKY_FILES_TOKEN": "short"})
        ok(False, "a short service token is refused at start")
    except SystemExit:
        ok(True, "a short service token is refused at start")

    print(f"\n{'all checks pass' if not FAILS else str(len(FAILS)) + ' failed'}")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
