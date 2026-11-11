"""Stripe source: POST /stripe, a webhook endpoint signed with HOOK_RELAY_STRIPE_SECRET.

Signature: the Stripe-Signature header "t=<unix time>,v1=<hex>[,v1=...]", where v1 is the
HMAC-SHA256 of "<t>.<raw body>" with the endpoint's signing secret, and t may be at most
TOLERANCE_SECONDS old (https://docs.stripe.com/webhooks, "Verify signatures manually").
Forwards only invoice.paid, invoice.sent and invoice.payment_failed, kind unchanged. Events go
to the routine STRIPE.
"""

import hashlib
import hmac
import time

from starlette.requests import Request
from starlette.routing import Route

from . import signed

NAME = "stripe"
ROUTINE = "STRIPE"
SECRET = "HOOK_RELAY_STRIPE_SECRET"
TOLERANCE_SECONDS = 300  # Stripe's libraries' default
KINDS = ("invoice.paid", "invoice.sent", "invoice.payment_failed")
# Currencies whose amounts Stripe gives in whole units, or in thousandths (https://docs.stripe.com/currencies).
# UGX and ISK are zero-decimal but Stripe still gives them in hundredths ("Special cases"), so they stay at 2.
ZERO_DECIMAL = set("bif clp djf gnf jpy kmf krw mga pyg rwf vnd vuv xaf xof xpf".split())
THREE_DECIMAL = set("bhd jod kwd omr tnd".split())


def configured(settings) -> bool:
    return bool(settings.secret(SECRET))


def signature_problem(secret: str, body: bytes, header: str, now: float | None = None) -> str | None:
    """None when the header signs the body with the secret within the tolerance, else the reason."""
    timestamp, signatures = None, []
    for part in header.split(","):
        key, _, value = part.strip().partition("=")
        if key == "t":
            timestamp = value
        elif key == "v1":
            signatures.append(value.encode())
    if not timestamp or not timestamp.isdigit() or not signatures:
        return "missing signature"
    expected = hmac.new(secret.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest().encode()
    if not any([hmac.compare_digest(s, expected) for s in signatures]):
        return "wrong signature"
    if int(timestamp) < (time.time() if now is None else now) - TOLERANCE_SECONDS:
        return "signature too old"
    return None


def amount(value, currency) -> str | None:
    if not isinstance(value, int) or isinstance(value, bool) or not isinstance(currency, str):
        return None
    currency = currency.lower()
    places = 0 if currency in ZERO_DECIMAL else 3 if currency in THREE_DECIMAL else 2
    return f"{value / 10**places:,.{places}f} {currency.upper()}"


def event_from(data: dict) -> tuple[dict | None, str, str | None]:
    """The outbound event, or None and the reason it is dropped; plus the event id when known."""
    kind = data.get("type")
    stripe_id = signed.text(data.get("id"))
    event_id = f"stripe-{stripe_id}" if stripe_id else None
    if kind not in KINDS:
        return None, f"event {kind if isinstance(kind, str) else '-'}", event_id
    if not event_id:
        return None, "missing event id", None
    invoice = signed.obj(data, "data", "object")
    customer = invoice.get("customer")
    if isinstance(customer, dict):  # expanded customer object
        customer = customer.get("name") or customer.get("id")
    paid = kind == "invoice.paid"
    money = amount(invoice.get("amount_paid" if paid else "amount_due"), invoice.get("currency"))
    return {
        "source": NAME,
        "kind": kind,
        "occurred_at": signed.from_epoch(data.get("created")) or signed.now(),
        "project_hint": signed.text(invoice.get("customer_name")) or signed.text(customer),
        "title": signed.text(invoice.get("number")),
        "summary": money,
        "url": signed.text(invoice.get("hosted_invoice_url")),
        "actor": None,
        "event_id": event_id,
    }, "", event_id


def routes(relay) -> list[Route]:
    async def receive(request: Request):
        secret = relay.settings.secret(SECRET)
        if not secret:
            return signed.unauthorized(relay, NAME, "not configured")
        body = await request.body()
        header = request.headers.get("stripe-signature")
        if not header:
            return signed.unauthorized(relay, NAME, "missing signature")
        problem = signature_problem(secret, body, header)
        if problem:
            return signed.unauthorized(relay, NAME, problem)
        data = signed.json_object(body)
        if data is None:
            return signed.answer(relay, NAME, None, "invalid body")
        event, reason, event_id = event_from(data)
        return signed.answer(relay, NAME, event, reason, event_id)

    return [Route("/stripe", receive, methods=["POST"])]
