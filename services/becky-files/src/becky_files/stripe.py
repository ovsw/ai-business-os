"""Stripe, read only: the month's invoice PDFs and the five Balance reports.

Stripe's MCP server cannot make report runs or reach files (issue #258), so the service does it with
the same restricted Agent key Becky's Stripe connector has, all permissions Read. A report run is a
read in Stripe's terms. Nothing here can create, change, pay or refund anything.
"""

import asyncio
import calendar
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx

from .settings import Settings

# The five downloads on the Dashboard's Balance report page; Ovi sends all five (wiki, 2026-10-05).
REPORTS = ["balance.summary.1",
           "balance_change_from_activity.summary.1", "balance_change_from_activity.itemized.3",
           "payouts.summary.1", "payouts.itemized.3"]
# Maria wants each payment's invoice number and client (Ovi's email, 2026-11-10): the itemized
# activity report gets those after its default columns (Stripe's report reference).
COLUMNS = {
    "balance_change_from_activity.itemized.3": [
        "balance_transaction_id", "created", "available_on", "currency", "gross", "fee", "net",
        "reporting_category", "description", "invoice_number", "customer_name"],
}
# Invoices are listed from this long before the month, then kept by their invoice date.
LOOKBACK = 120 * 86400
# An invoice made after the month with its date set back into it (effective_at) still belongs to the month.
LOOKAHEAD = 62 * 86400


class StripeError(Exception):
    pass


def month_bounds(month: str, tz: str) -> tuple[int, int, str, str]:
    """'2026-10' -> (start, end) as Unix times in tz, and the first and last day as text."""
    try:
        year, mon = (int(x) for x in month.split("-"))
        z = ZoneInfo(tz)
        start = datetime(year, mon, 1, tzinfo=z)
    except (ValueError, TypeError) as e:
        raise StripeError(f"'{month}' is not a month like 2026-10") from e
    end = datetime(year + (mon == 12), mon % 12 + 1, 1, tzinfo=z)
    last = calendar.monthrange(year, mon)[1]
    return int(start.timestamp()), int(end.timestamp()), f"{year}-{mon:02d}-01", f"{year}-{mon:02d}-{last:02d}"


class Stripe:
    def __init__(self, settings: Settings):
        self.s = settings

    def _ready(self) -> None:
        if not self.s.stripe_ready:
            raise StripeError("Stripe is not set up on the server (no BECKY_STRIPE_KEY); Ovi runs scripts/becky-wizard.sh")

    async def _call(self, client: httpx.AsyncClient, method: str, path: str, data=None, params=None) -> dict:
        r = await client.request(method, f"{self.s.stripe_api}{path}", data=data, params=params,
                                 headers={"Authorization": f"Bearer {self.s.stripe_key}"})
        if r.status_code != 200:
            try:
                msg = r.json()["error"]["message"]
            except Exception:
                msg = r.text[:200]
            raise StripeError(f"Stripe {method} {path}: {r.status_code} {msg}")
        return r.json()

    async def invoices(self, month: str) -> list[dict]:
        """Finalized invoices whose invoice date (effective_at) is in the month, oldest first."""
        self._ready()
        start, end, *_ = month_bounds(month, self.s.timezone)
        out, after = [], None
        async with httpx.AsyncClient(timeout=60) as client:
            while True:
                params = {"created[gte]": start - LOOKBACK, "created[lt]": end + LOOKAHEAD, "limit": 100}
                if after:
                    params["starting_after"] = after
                page = await self._call(client, "GET", "/v1/invoices", params=params)
                for inv in page.get("data", []):
                    when = inv.get("effective_at") or (inv.get("status_transitions") or {}).get("finalized_at")
                    if inv.get("status") in ("draft", "void") or not when or not (start <= when < end):
                        continue
                    out.append({"number": inv.get("number") or inv["id"], "id": inv["id"], "date": when,
                                "customer": inv.get("customer_name") or "", "total": inv.get("total"),
                                "currency": inv.get("currency"), "status": inv.get("status"),
                                "pdf": inv.get("invoice_pdf")})
                if not page.get("has_more") or not page.get("data"):
                    break
                after = page["data"][-1]["id"]
        return sorted(out, key=lambda i: (i["date"], i["number"]))

    async def pdf(self, url: str) -> bytes:
        async with httpx.AsyncClient(timeout=120, follow_redirects=True) as client:
            r = await client.get(url)
        if r.status_code != 200 or not r.content.startswith(b"%PDF"):
            raise StripeError(f"the invoice PDF did not download ({r.status_code})")
        return r.content

    async def reports(self, month: str) -> list[tuple[str, bytes]]:
        """The five reports as (file name, CSV bytes), named the way Stripe's Dashboard names them."""
        self._ready()
        start, end, first, last = month_bounds(month, self.s.timezone)
        tzname = self.s.timezone.replace("/", "-")
        async with httpx.AsyncClient(timeout=120, follow_redirects=True) as client:
            runs = {}
            for t in REPORTS:
                data = {"report_type": t, "parameters[interval_start]": start,
                        "parameters[interval_end]": end, "parameters[timezone]": self.s.timezone}
                for i, c in enumerate(COLUMNS.get(t, [])):
                    data[f"parameters[columns][{i}]"] = c
                runs[t] = (await self._call(client, "POST", "/v1/reporting/report_runs", data=data))["id"]
            done: dict[str, bytes] = {}
            deadline = time.monotonic() + self.s.report_timeout_seconds
            while len(done) < len(runs):
                for t, rid in runs.items():
                    if t in done:
                        continue
                    run = await self._call(client, "GET", f"/v1/reporting/report_runs/{rid}")
                    if run.get("status") == "succeeded":
                        fid = (run.get("result") or {}).get("id")
                        r = await client.get(f"{self.s.stripe_files}/v1/files/{fid}/contents",
                                             headers={"Authorization": f"Bearer {self.s.stripe_key}"})
                        if r.status_code != 200:
                            raise StripeError(f"Stripe's file for {t} did not download ({r.status_code}); the key needs Files: Read")
                        done[t] = r.content
                    elif run.get("status") == "failed":
                        raise StripeError(f"Stripe report {t} failed: {run.get('error')}")
                if len(done) < len(runs):
                    if time.monotonic() > deadline:
                        raise StripeError(f"Stripe reports still running after {int(self.s.report_timeout_seconds)} s: "
                                          + ", ".join(t for t in runs if t not in done))
                    await asyncio.sleep(5 if self.s.stripe_api.startswith("https://") else 0.05)
        return [(f"Stripe_{t}_{first}_to_{last}_{tzname}.csv", done[t]) for t in REPORTS]
