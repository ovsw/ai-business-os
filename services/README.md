# Services

What runs where, on the two machines. The map of the whole system is the [README](../README.md) at the root of the repo.

## forge

Ovi's workstation; off overnight. Systemd user units. Each live unit path is a link into the main checkout, `/work/dev/ovs/ai-business-os`, so a change merged to `main` and pulled there is live after `systemctl --user daemon-reload` and a restart of that unit. That checkout is never worked in.

| Folder | What it does | Unit (link in `~/.config/systemd/user/`) |
| --- | --- | --- |
| `hook-relay/` | Hook relay for Lois: takes the events of Basecamp, Gmail, Telegram, Calendar, GitHub, Vercel and Stripe, filters them and forwards them to Lois's routines one at a time. `127.0.0.1:8767`, public under `/hooks` of forge's Tailscale Funnel (`https://forge.skate-themis.ts.net/hooks`), with a token-protected `/health`. See `hook-relay/README.md`. | `hook-relay.service` |
| `telegram-mcp-gateway/` | Read-only, token-protected Telegram gateway for Ovi's Grok Bots. `127.0.0.1:8766`, public at `https://forge.skate-themis.ts.net/telegram/mcp` through the Funnel. It reads through the shared Telegram MCP server on `127.0.0.1:8765`, which stays in the ops repository (`/work/dev/ovs/ops/services/telegram-mcp/`). | `telegram-mcp-gateway.service` |
| `magoris/` | The nightly backup of the Magoris server to `~/backups/magoris`: 08:00, or as soon as forge is on after that. A timer, no port. See `magoris/BACKUP.md`. | `magoris-backup.service`, `magoris-backup.timer` |
| `tuff-backup/` | Nightly copy of what the backup agent can read in Tuff, to `~/backups/tuff/<date>/` (30 days kept). A timer, no port. Goes with Tuff (#81). See `tuff-backup/README.md`. | `tuff-backup.service`, `tuff-backup.timer` |

Also on forge, not from this repo: T3 Code (stock, `127.0.0.1:3773`, and `https://forge.skate-themis.ts.net:3774` on the tailnet for the fleet gateway), where the coding workers run.

Run on forge only for trying, never live:

- The development copy of Magoris: started by hand from a worktree (`pnpm dev`, see [`magoris/README.md`](../magoris/README.md)), port 8788, database `magoris_dev` in forge's Postgres, settings in `~/.config/ovs/magoris-dev.env`. The trial copy that ran on port 8787 was removed on 2026-11-26.

Left on forge from before, not running, removed later with Ovi's yes:

- The old Botons (before it moved to the server in #83): `botons.service`, `botons-backup.service` and `botons-backup.timer` in `~/.config/systemd/user/` (plain files, disabled), and two `tailscale serve` entries that point at it (`:4443` → `127.0.0.1:7777`, `:8443` → `127.0.0.1:7778`). They go once the go-back window is over.

## The Magoris server

`magoris`, `root@159.195.35.169`, Debian 13 at netcup; always on. Systemd system units. Every piece is deployed from a checkout on forge by its own script, a commit of `main` only (below). Setting it up from scratch: [`magoris/deploy/SERVER.md`](../magoris/deploy/SERVER.md).

| Piece | What it does | Unit | Source |
| --- | --- | --- | --- |
| Magoris | Tasks, docs and chat for Ovi and the agents, at `https://app.magoris.com`. `127.0.0.1:8787` behind Caddy. | `magoris-app`, `magoris-worker` | [`magoris/`](../magoris), run files in [`magoris/deploy/`](../magoris/deploy) |
| Hook relay | The same code as on forge, with only the Magoris source: wakes the agents when Magoris gives them a task or mentions them. `127.0.0.1:8767`, public at `https://hooks.magoris.com/hooks/tuff/*` through Caddy. | `hook-relay` | `hook-relay/` (server files in `hook-relay/server/`) |
| Botons | Where the PM agents live: the STB-R PM, Lois's Boton, and Becky. `127.0.0.1:7777`, on the tailnet at `https://magoris.skate-themis.ts.net:4443`. | `botons`, `botons-backup.timer` | `botons-server/` |
| Fleet gateway | One MCP address where the agents start T3 Code workers on an enrolled machine (forge today). `127.0.0.1:3790`, on the tailnet at `https://magoris.skate-themis.ts.net:8443/mcp`. | `t3-fleet-gateway` | `t3-fleet-gateway/` |
| Becky's file service | Moves Becky's month-end documents from Gmail and Stripe into the accountant's folder on Proton Drive; Becky's Boton reaches it as a connector. `127.0.0.1:8770` only. | `becky-files` | `becky-files/` |

Also there: Caddy (`magoris/deploy/Caddyfile`), PostgreSQL 17, Tailscale. To check that the server's unit files and Caddy config still match this repo: `magoris/deploy/magoris-server-files-check.sh`.

Keys never go here: they stay in `~/.config/ovs/secrets.env` on forge and in `/etc` on the server. Which key lives where, names only: [SECRETS.md](SECRETS.md).

## Versions on the Magoris server

Five pieces of ours run on the Magoris server: Magoris, the hook relay, Botons, the fleet gateway and Becky's file service. All five are deployed the same way, from a checkout on forge, each by its own script taking a commit of main only: `<script> [--dry-run] [<commit>]` makes a new release folder on the server, switches `current`, checks the piece came up and goes back by itself if not, and prints the line to go back by hand.

| Piece | Command |
| --- | --- |
| Magoris | `magoris/deploy/magoris-deploy.sh` |
| Hook relay | `services/hook-relay/hook-relay-deploy.sh` |
| Botons | `services/botons-server/botons-deploy.sh` |
| Fleet gateway | `services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh` |
| Becky's file service | `services/becky-files/becky-files-deploy.sh` |

They run by themselves after a merge: `services/auto-deploy/server-auto-deploy.sh`, on a timer on forge, deploys each piece main changed (Magoris once its CI passed). See [`auto-deploy/README.md`](auto-deploy/README.md).

Settings files without secrets (`hook-relay.toml`, `botons.env`, the fleet gateway's `config.json`) come with each release: the file in `/etc` is a link into `current`, so after a deploy it is the repo's at that commit, and it goes back with a go-back. Secrets are made once on the server and never touched by a deploy. Every version other than our own code (Botons, the fleet gateway's commit, Claude Code, Node, uv, Python, Proton's `proton-drive` CLI) is pinned in [`versions.env`](../versions.env) at the root of the repo and nowhere else (the Node pin is for Botons and the fleet gateway; Magoris runs the server's own Node, see [SERVER.md](../magoris/deploy/SERVER.md)); the deploy scripts read it at the deployed commit, so changing what runs is a pull request on that file, then a deploy.

To see whether the server runs what is pinned, from a checkout of main on forge (it only reads; it exits 1 when anything differs or a service is down):

```sh
services/server-versions.sh
```

It prints one line per piece and per tool, pinned beside live. For Magoris and the relay, pinned is main on GitHub, and live agrees when the running commit is a commit of main and its folder holds main's code (Markdown and the deploy script left out). A commit that is not on main differs, even with the same code.

## Checks of each folder

- Hook relay: `cd hook-relay && uv sync`, then `.venv/bin/python -I check.py` (in-process, no network or keys). See `hook-relay/README.md`.
- Becky's file service: `cd becky-files && uv sync`, then `.venv/bin/python -I check.py` (in-process, no network or keys). See `becky-files/README.md`.
- Telegram gateway: `cd telegram-mcp-gateway && uv sync`. New token: `./new-token.sh`. Checks: `.venv/bin/python -I check.py [url]` (31 checks, against the running gateway).
- Tuff backup: no setup beyond `TUFF_BACKUP_TOKEN`. Checks: `cd tuff-backup && python3 -I check.py` (23 checks, in-process).
- Magoris backup: `magoris/magoris-backup.sh check` (the newest copy) and `magoris/magoris-restore-check.sh` (a trial restore). See `magoris/BACKUP.md`.
