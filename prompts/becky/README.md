# Becky's prompts (Botons)

> **Stopped 2026-12-07.** The month-end paperwork moved to T3 Code on forge: the `month-end-paperwork` skill in
> `/work/dev/ovs/end-of-month-paperwork`, started on the 2nd and 8th at 09:00 by `month-end-paperwork.timer`
> (forge, user unit) through a T3 Code scheduled task. Botons is stopped and disabled on the server, and so are
> `becky-files` and `becky-chat-inbox.path`; their data is kept. The Proton CLI and its session under the
> `becky-files` user stay: the month-end tool uploads through them (`eom/drive.py`).

The texts that make Becky, the Worker that prepares the month-end paperwork for Maria, the accountant, in
Botons on the Magoris server (`services/botons-server`). This folder is the source of truth for them. Her
spec is [issue #258](https://github.com/ovsw/ai-business-os/issues/258); she replaces the Grok Bot that
prepared October 2026's package.

Each month she builds the month's folder on Proton Drive (`*Sorted/ROVST Export Contabilitate/<Luna> <an>`),
fills it from Gmail and Stripe, checks every bank line against a document, and reports to Ovi in her chat (each report is also kept in `Rapoarte Becky` on Proton Drive, beside the month folders).
Ovi checks, makes the share link and sends Maria the email. She never sends, shares or deletes anything:
her tools cannot.

| File | Goes into |
|---|---|
| [instructions.md](instructions.md) | the bot "Becky", its Instructions |
| [routines/pachetul-lunii.md](routines/pachetul-lunii.md) | the routine "Pachetul lunii" of that bot, its instruction |
| [routines/factura-stripe.md](routines/factura-stripe.md) | the routine "Factura Stripe" of that bot, its instruction |

## How a change reaches Botons

1. Change the file in a pull request. Ovi approves it.
2. After the merge, from a checkout of main on forge: `services/botons-server/becky-botons.py --dry-run`,
   then `services/botons-server/becky-botons.py`. It sets her instructions, connectors and routines through
   Botons' API (with a paired device's token, `HOOK_RELAY_TUFF_ROUTINE_KEY`, read on the server).
3. `services/botons-server/botons-prompts-check.sh`: every line `same`.

## Settings

Made by `services/botons-server/becky-botons.py`.

| | Becky | Routine "Pachetul lunii" | Routine "Factura Stripe" |
|---|---|---|---|
| Brain, model, effort | Claude (`claude-cli`), `opus`, high | the bot's | the bot's |
| Access | Workspace (sandboxed), time zone Europe/Bucharest | | |
| Connectors | `becky-files` (Becky's file service, `http://127.0.0.1:8770/mcp`, key `BECKY_FILES_TOKEN`), `stripe-becky` (`https://mcp.stripe.com`, key `BECKY_STRIPE_KEY`). No browser, no Magoris. | | |
| Trigger | | schedule `0 9 2 * *`: the 2nd of each month, 09:00 | schedule `0 9 8 * *`: the 8th, 09:00 |
| What it does | | last month's folder, everything, and the report | Stripe's fee invoice (Ovi downloads it after Stripe's email around the 6th), the bank lines again, the report of what changed |
| Session, notifications | | her chat, always | her chat, always |

Turns may run up to an hour (`BOTONS_TURN_TIMEOUT_MS=60m` in `services/botons-server/botons.env`): a month is
dozens of searches and saves, and each Proton Drive call takes seconds.

## What only Ovi can do

`scripts/becky-wizard.sh`, on forge: the Google sign-in client and Gmail consent (read-only), the Stripe
Agent key (Read permissions only), the Proton Drive sign-in on the server. The keys go to
`~/.config/ovs/secrets.env` and `/etc/becky-files/secrets.env` (`services/SECRETS.md`).

Each month, Ovi exports the Banca Transilvania statements (PDF) into `Extrase Cont` and the transactions
CSV into `Lista Tranzactii` of the month's folder, the Relume invoices into
`Facturi Primite/Relume` (they reach no mailbox Becky reads). The invoices that never come by email from
Setapp, shadcnblocks, Raster, Paper, Cloudflare and AppSumo, and Stripe's fee invoice, are downloaded on forge by the month-end tool's hidden
browser on the 2nd and the 8th at 08:30, before her routines (`services/becky-files/forge/`). When a billing
login has lapsed, forge's desktop says so; Ovi signs in again with
`/work/dev/ovs/end-of-month-paperwork/setup/login-wizard.sh`. Anything still not there is in her report as
missing, with its billing page; what Ovi puts in a provider's folder himself she counts.

## Asking her

In her chat in Botons (`https://magoris.skate-themis.ts.net:4443`): "Do October 2026 again", "Look for the
Railway invoice of November", "Run a test of October into Test Becky/Octombrie 2026, copying the bank
files from Octombrie 2026".
