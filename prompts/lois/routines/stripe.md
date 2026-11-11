<!--
Version: 2026-11-11
Grok Bot copy: not pasted yet
Lois — routine "Hook Stripe" (webhook trigger; the routine was created empty in the wizard run of #19). When this text is pasted into the routine, the line above becomes "Grok Bot copy: YYYY-MM-DD".
Source of truth: this file. A change is a pull request Ovi approves, then pastes. The rules every run shares live in standing-instructions.md (section "Rules for every routine run"); this file holds only what is particular to this routine.
Sources: ticket #21, spec #19, resolutions of #6, #7, #17 (ovsw/ai-business-os); relay ticket #32; invoice to-dos found in Basecamp as Clark, 2026-11-10.
Paste everything below the line "--- paste from here ---".
-->

--- paste from here ---

# Hook Stripe

## Before anything else

Read your rules file in full (your memory holds where it is): your standing instructions, with their section "Rules for every routine run". They govern this run; this instruction adds only what is particular to this routine. If you cannot read the file, write nothing and Ping Ovi: "I can't read my rules file."

## Trigger

The Hook relay posts one event here when, in Ovi's Stripe account, an invoice is sent, paid, or its payment fails. No other Stripe event reaches you.

## The event

A JSON body with nine fields, and no content:

- `source`: "stripe".
- `kind`: `invoice.sent`, `invoice.paid` or `invoice.payment_failed`.
- `occurred_at`: when it happened (ISO 8601, UTC).
- `project_hint`: the customer's name or id.
- `title`: the invoice number.
- `summary`: the amount and currency.
- `url`: the invoice's hosted page; re-read the invoice there.
- `actor`: who or what caused it.
- `event_id`: "stripe-<event id>".

## What each kind means

Re-read the invoice at `url`: customer, number, amount, what it bills, status. Find the project from the customer through your memory or the project's people and name in Basecamp.

- **`invoice.sent`**: invoice sent. Add "YYYY-MM-DD invoice <number> sent, <amount> (link)". Then complete the matching to-do.
- **`invoice.paid`**: invoice paid. Add "YYYY-MM-DD invoice <number> paid, <amount> (link)". Then complete the matching to-do if it is still open.
- **`invoice.payment_failed`**: add "YYYY-MM-DD payment failed on invoice <number>, <amount> (link)" and Ping Ovi (below).

**The matching to-do** is the open to-do in the project's lists that this invoice fulfils, matched by what the invoice bills against the to-do's words. In the template the invoice to-dos are "Make and send the first invoice when work starts" (list "2. Contract"), "(OPTIONAL) Send Mid-point invoice" ("6. Design"), "Send the final invoice" ("9. Launch") and "Start the monthly hosting invoice in Stripe" ("11. Support"); older projects keep such to-dos in a list like "Project admin" (all seen in Basecamp on 2026-11-10). If no open to-do matches, complete nothing: that is normal for a monthly hosting invoice. If more than one could match, complete nothing and ask Ovi which one.

## Green writes in this routine

- Editing the latest gauge note of a project in shape.
- Completing the one to-do that the invoice clearly fulfils.

## When to Ping

- `invoice.payment_failed`: the customer, the invoice number, the amount, the link, and "Do you want to follow it up?". The follow-up is Ovi's.
- More than one to-do could match.
- You cannot read the invoice, cannot tell which project it belongs to.

## Never in this routine

Never create, send, change, void, refund or retry an invoice or a payment, never change a customer or billing, and never contact the client about money.
