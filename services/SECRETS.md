# Secrets map

Which key lives where and what uses it. Names only: no value is ever written here, in a commit, in a report or in kept command output. Read from both machines on 2026-11-26 (#99).

Two machines hold secrets: forge (Ovi's workstation), in `~/.config/ovs`, and the Magoris server (`root@159.195.35.169`), in `/etc`. Nothing in this repo holds one. A deploy never writes a secrets file; they are made once by hand (new server: [SERVER.md](../magoris/deploy/SERVER.md)).

## One token, several places

The same value under more than one name or in more than one file. Change one, change them all.

| Token | Where it is |
|---|---|
| Claude's Magoris token | forge `secrets.env`: `MAGORIS_TOKEN_CLAUDE` and `HOOK_RELAY_TUFF_TOKEN_CLAUDE`. Server `/etc/hook-relay/secrets.env`: `HOOK_RELAY_TUFF_TOKEN_CLAUDE`. Also inside `tuff-claude-mcp.json` on both machines (the `Authorization` header). |
| The STB-R PM's Magoris token | forge `secrets.env`: `MAGORIS_TOKEN_STB_R_PM` and `HOOK_RELAY_TUFF_TOKEN_STB_R_PM`. Also in Botons' database on the server, as the PM's `tuff` connector. |
| The server's Claude token | forge `secrets.env`: `CLAUDE_CODE_OAUTH_TOKEN_SERVER`. Server: `/etc/botons/claude-oauth-token` and `/etc/hook-relay/claude-oauth-token`. |
| Claude's fleet gateway token | forge `secrets.env`: `T3_FLEET_GATEWAY_TOKEN_CLAUDE`. Server `/etc/hook-relay/secrets.env`: `HOOK_RELAY_FLEET_TOKEN_CLAUDE`. |
| The STB-R PM's fleet gateway token | forge `secrets.env`: `T3_FLEET_GATEWAY_TOKEN_STB_R_PM`. Also in Botons' database on the server, as the PM's `fleet` connector. |
| The CPC-R PM's Magoris token and fleet gateway token | forge `secrets.env`: `MAGORIS_TOKEN_CPC_R_PM` and `T3_FLEET_GATEWAY_TOKEN_CPC_R_PM`. Also in Botons' database on the server, as the manager's `tuff-cpc-r` and `fleet-cpc-r` connectors. |
| Lois's Magoris token | forge `secrets.env`: `MAGORIS_TOKEN_LOIS`. Also in Botons' database on the server, as Lois's `tuff-lois` connector. |
| Becky's file service key and her Gmail and Stripe keys | forge `secrets.env` and server `/etc/becky-files/secrets.env`: `BECKY_FILES_TOKEN`, `BECKY_GMAIL_CLIENT_ID`, `BECKY_GMAIL_CLIENT_SECRET`, `BECKY_GMAIL_REFRESH_TOKEN`, `BECKY_STRIPE_KEY`, all written by `scripts/becky-wizard.sh`. `BECKY_FILES_TOKEN` and `BECKY_STRIPE_KEY` are also in Botons' database on the server, as Becky's `becky-files` and `stripe-becky` connectors (`services/botons-server/becky-botons.py` puts them there). |
| Magoris's webhook secret for the relay | forge `secrets.env` and server `/etc/hook-relay/secrets.env`: `HOOK_RELAY_TUFF_SECRET`. Also set in Magoris, on the webhook itself. |
| The key of the PM's wake-up routine | forge `secrets.env` and server `/etc/hook-relay/secrets.env`: `HOOK_RELAY_TUFF_ROUTINE_KEY`. Botons made it (the routine "Tuff wake-up"). It is a paired device's token: it opens all of Botons' API, not only the wake-up. |

`HOOK_RELAY_HEALTH_TOKEN` has the same name on both machines but a different value on each: one per relay.

The copies in forge's `secrets.env` of tokens that only the server uses are the spare a new server is set up from.

## Forge: `~/.config/ovs`

### `secrets.env`

| Keys | What uses them |
|---|---|
| `HOOK_RELAY_GENERIC_SEGMENT`, `HOOK_RELAY_GMAIL_SEGMENT`, `HOOK_RELAY_CALENDAR_SEGMENT`, `HOOK_RELAY_CALENDAR_CHANNEL_TOKEN`, `HOOK_RELAY_GMAIL_TOPIC`, `HOOK_RELAY_BASECAMP_SECRET`, `HOOK_RELAY_GITHUB_SECRET`, `HOOK_RELAY_STRIPE_SECRET`, `HOOK_RELAY_VERCEL_SECRET`, `HOOK_RELAY_VERCEL_SECRET_2` | The hook relay on forge (`services/hook-relay/run.sh`): how each sender's call is recognised. |
| `HOOK_RELAY_<SOURCE>_ROUTINE_URL` and `HOOK_RELAY_<SOURCE>_ROUTINE_KEY` for `TEST`, `BASECAMP`, `GMAIL`, `TELEGRAM`, `GITHUB`, `VERCEL`, `STRIPE`, `CALENDAR` | The hook relay on forge: the Grok Bot routine each source wakes (Lois). |
| `HOOK_RELAY_HEALTH_TOKEN` | The hook relay on forge: its health page. Lois's daily catch-up reads it. |
| `HOOK_RELAY_TUFF_SECRET`, `HOOK_RELAY_TUFF_ROUTINE_URL`, `HOOK_RELAY_TUFF_ROUTINE_KEY`, `HOOK_RELAY_TUFF_TOKEN_CLAUDE`, `HOOK_RELAY_TUFF_TOKEN_STB_R_PM` | The Magoris source of the relay. It runs on the server now; these are the spare. `HOOK_RELAY_TUFF_ROUTINE_URL` is not secret (Botons' address on the server). |
| `MAGORIS_TOKEN_CLAUDE`, `MAGORIS_TOKEN_STB_R_PM` | The agents' Magoris tokens: Claude on forge (its Magoris connector), the Tuff-to-Magoris move script (`services/magoris`). |
| `CLAUDE_CODE_OAUTH_TOKEN_SERVER` | Spare of the server's Claude token (renewing it: `services/botons-server/README.md`). |
| `T3_FLEET_GATEWAY_TOKEN_CLAUDE`, `T3_FLEET_GATEWAY_TOKEN_STB_R_PM` | The fleet gateway's tokens for its two callers, written by `services/t3-fleet-gateway/fleet-gateway-token-rotate.sh`. |
| `MAGORIS_TOKEN_OVI` | Ovi's own Magoris API token (made by him in Magoris, 2026-11-27): `basecamp-copy` (`magoris/server/scripts/basecampCopy.ts`) copies Basecamp projects in as him. |
| `MAGORIS_TOKEN_CPC_R_PM`, `T3_FLEET_GATEWAY_TOKEN_CPC_R_PM` | The CPC-R PM (`prompts/cpc-r-pm`), made by `services/magoris/pm-add.py`: spares of its Botons connectors. |
| `MAGORIS_TOKEN_LOIS` | Lois, the Chief of Staff bot in Botons (not the Grok Bot of the same name, which is being phased out): the spare of her Botons connector `tuff-lois`. Her seat in Magoris is the agent "Lois", made 2026-11-27 with `magoris/server/src/agentSeat.ts`. |
| `BECKY_FILES_TOKEN`, `BECKY_GMAIL_CLIENT_ID`, `BECKY_GMAIL_CLIENT_SECRET`, `BECKY_GMAIL_REFRESH_TOKEN`, `BECKY_STRIPE_KEY` | Becky, the month-end paperwork Worker (`prompts/becky`, issue #258): the key of her file service (`services/becky-files`); its Google sign-in client (project `claude-ai-os`, Desktop app) and Ovi's Gmail consent, read-only (`gmail.readonly`); a Stripe Agent restricted key with Read permissions only. Spares of the server's copies; `services/botons-server/becky-botons.py` reads the two connector keys from here. |
| `TELEGRAM_GATEWAY_TOKEN` | The Telegram gateway on forge (`services/telegram-mcp-gateway`) and the relay's Telegram source. |
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Telegram tools on forge, outside this repo. |
| `TUFF_BACKUP_TOKEN` | `services/tuff-backup` and the move script. Goes with Tuff (#81). |
| `UNSPLASH_ACCESS_KEY`, `WEBFLOW_API_TOKEN`, `FORMSPARK_FORM_ID`, `GEMINI_API_KEY`, `NETLIFY_TOKEN`, `AIRTABLE_TOKEN`, `CLARK_COSTS_PASSWORD`, `AIRBNB_NAME_1` to `_3`, `AIRBNB_ICAL_1` to `_3`, and every key that starts with `MDC_`, `RBP_`, `MFR_` or `CAC_` | Client sites and other tools. Nothing in this repo reads them. |

### Other files

| File | Holds | What uses it |
|---|---|---|
| `hook-relay.toml` | The forge relay's settings | `services/hook-relay/run.sh` |
| `tuff-claude-mcp.json` | Claude's Magoris connector: address and `Authorization` header | Spare of the server's copy |
| `magoris-dev.env` | The development copy of Magoris on forge: `PORT`, `APP_URL`, `DATABASE_URL`, `DATABASE_URL_APP`, `DATABASE_URL_WORKER`, `JWT_SECRET`, `UPDATE_CHECK`, `DEV_EMAIL`, `DEV_PASSWORD` | The development copy (`magoris_dev` database, port 8788) |
| `magoris-db.env` | `POSTGRES_PASSWORD` | Postgres on forge, for the development copy |
| `magoris-forge.env` | Ids, sign-in and tokens of the trial copy: eight keys that start with `MAGORIS_FORGE_` | Nothing: the trial copy was removed on 2026-11-26. An old copy, see below. |
| `netcup-scp-token.json`, `rclone.conf`, `rclone-both.conf`, `billing-browser/` | Sign-ins for the server host's control panel, cloud drives and a browser profile | Tools outside this repo |

### The nightly backup

`~/backups/magoris/<date>/` holds copies of the server's secrets: `magoris.env`, `roles.sql` (password hashes), Botons' database and, since #101, the fleet gateway's `gateway.db` and `gateway.key`. Files 0600, folders 0700, outside every repository ([BACKUP.md](magoris/BACKUP.md)).

## The Magoris server: `/etc`

| File | Keys | What uses them |
|---|---|---|
| `/etc/magoris.env` | Secret: `DATABASE_URL`, `DATABASE_URL_APP`, `DATABASE_URL_WORKER`, `JWT_SECRET`, `ENCRYPTION_KEY`, `SETUP_TOKEN`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_PRIVATE_KEY`. Settings: `NODE_ENV`, `PORT`, `APP_URL`, `UPDATE_CHECK`, `STORAGE_DIR`, `BACKUP_DIR`, `UV_THREADPOOL_SIZE`, `AGENT_CHAIN_MOST`, `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_CLIENT_ID`. | Magoris (`magoris-app`, `magoris-worker`). In the nightly backup; a restore needs `JWT_SECRET` and `ENCRYPTION_KEY`. |
| `/etc/botons/claude-oauth-token` | The server's Claude token, the whole file | Botons, through `botons-claude` |
| `/etc/botons/env` | No secrets: a link into the running release (`services/botons-server/botons.env`) | Botons |
| `/etc/hook-relay/secrets.env` | `HOOK_RELAY_TUFF_SECRET`, `HOOK_RELAY_TUFF_ROUTINE_URL`, `HOOK_RELAY_TUFF_ROUTINE_KEY`, `HOOK_RELAY_TUFF_TOKEN_CLAUDE`, `HOOK_RELAY_FLEET_TOKEN_CLAUDE`, `HOOK_RELAY_HEALTH_TOKEN` | The hook relay on the server |
| `/etc/hook-relay/claude-oauth-token` | The server's Claude token, the whole file | The relay's Claude, through `hook-relay-claude` |
| `/etc/hook-relay/tuff-claude-mcp.json` | Claude's Magoris connector: address and `Authorization` header | The relay's Claude |
| `/etc/hook-relay/hook-relay.toml` | No secrets: a link into the running release | The hook relay |
| `/etc/becky-files/secrets.env` (0600 root) | `BECKY_FILES_TOKEN`, `BECKY_GMAIL_CLIENT_ID`, `BECKY_GMAIL_CLIENT_SECRET`, `BECKY_GMAIL_REFRESH_TOKEN`, `BECKY_STRIPE_KEY` | Becky's file service (`becky-files`). Written over ssh by `scripts/becky-wizard.sh`. |
| `/etc/becky-files/becky-files.toml` | No secrets: a link into the running release | Becky's file service |
| `/etc/t3-fleet-gateway/config.json` | No secrets: a link into the running release | The fleet gateway |

Secrets on the server that are not in `/etc`:

| Where | Holds |
|---|---|
| `/var/lib/t3-fleet-gateway/data` (`gateway.db`, `gateway.key`) | The fleet gateway's callers' tokens (hashed), forge's T3 credential (in plain text) and the key that signs its approval codes. In the nightly backup since #101. |
| `/var/lib/t3-fleet-gateway/.ssh` | The key the gateway uses to reach forge for pairing |
| `/var/lib/botons/.botons/botons.db` | Botons' connector tokens (the PM's Magoris and fleet tokens, Becky's file service and Stripe keys) and its own sign-ins. In the nightly backup. |
| `/var/lib/becky-files` (`.gnupg`, `.password-store`) | The Proton Drive session of Becky's file service (Ovi's Proton account), in `pass` under a GPG key of the `becky-files` user with no passphrase. Not in the nightly backup: a new server signs in again with the wizard. |
| Magoris's database | Agents' tokens (hashed) and the GitHub connection, encrypted with `ENCRYPTION_KEY` |

## Old copies

Copies of secrets files left from the moves of 2026-11. They are deleted once the go-back window is over (with #81), after Ovi's yes.

Forge, `~/.config/ovs`:

- `secrets.env.bak-2026-11-03`, `secrets.env.bak-2026-11-06`, `secrets.env.bak-2026-11-10`, `secrets.env.bak-2026-11-10-1034`, `secrets.env.bak-before-magoris`
- `secrets.env.before-magoris-20261124`, `secrets.env.before-botons-move-20261124`, `secrets.env.before-relay-move-20261124`
- `hook-relay.toml.before-magoris-20261124`, `hook-relay.toml.before-botons-move-20261124`, `hook-relay.toml.before-relay-move-20261124`
- `tuff-claude-mcp.json.before-magoris-20261124`
- the three go-back notes: `magoris-switch-go-back.txt`, `botons-move-go-back.txt`, `relay-move-go-back.txt`
- `magoris-forge.env` (the removed trial copy; a copy is also in `~/backups/magoris-trial-2026-11-26`)

The server:

- `/etc/magoris.env.bak-20261124-152312`, `/etc/magoris.env.before-chain-most-20261124`, `/etc/magoris.env.before-releases-20261124-105750`
- `/etc/t3-fleet-gateway/config.json.before-relay-move-20261124`
- in `/var/lib/botons/.botons`: the three files whose names contain `.before-magoris-`

## Keeping this true

When a key is added, renamed or moved, change this file in the same pull request. To list the names in a file without showing a value:

```
sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' ~/.config/ovs/secrets.env
```
