# Services on forge

Systemd user services of the AI Business OS. These files are the source: the live unit paths are symlinks into the main checkout, `/work/dev/ovs/ai-business-os`, so a change merged to `main` and pulled there is the live version after `systemctl --user daemon-reload` and a restart of that service.

| Folder | Service | Live paths (symlinks) |
| --- | --- | --- |
| `telegram-mcp-gateway/` | Read-only, token-protected Telegram gateway for Ovi's Grok Bots, `127.0.0.1:8766`, public at `https://forge.skate-themis.ts.net/telegram/mcp` through Tailscale Funnel. It reads through the shared Telegram MCP server on `127.0.0.1:8765`, which stays in the ops repository (`/work/dev/ovs/ops/services/telegram-mcp/`). Moved here from the ops repository on 2026-11-10. | `~/.config/systemd/user/telegram-mcp-gateway.service` |
| `hook-relay/` | Hook relay: takes channel events, filters them and forwards them to Lois's routines one at a time, `127.0.0.1:8767`, with a token-protected `/health`. Two copies of the same code: on forge for Lois's sources (Basecamp, Gmail, Telegram, Calendar, GitHub, Vercel, Stripe), public under `/hooks` of the Tailscale Funnel; and **on the Magoris server** (system service `hook-relay`) for Magoris's wake-ups of the agents, public at `https://hooks.magoris.com/hooks/tuff/*` (#84). Server deploy: `services/hook-relay/hook-relay-deploy.sh` (commits of main only). | forge: `~/.config/systemd/user/hook-relay.service`; server: `/etc/systemd/system/hook-relay.service` |
| `tuff-backup/` | Nightly copy of everything the backup agent can read in Tuff, as files in `~/backups/tuff/<date>/` (30 days kept). A timer, no port. See `tuff-backup/README.md`. | `~/.config/systemd/user/tuff-backup.service`, `tuff-backup.timer` |
| `t3-fleet-gateway/` | **On the Magoris server, not forge** (system service). One MCP address for starting T3 Code workers on any enrolled machine (forge first), tailnet only at `https://magoris.skate-themis.ts.net:8443/mcp`. Replaces `t3-gateway/` once the PM moves to the server. See `t3-fleet-gateway/README.md`. | `/etc/systemd/system/t3-fleet-gateway.service` on the server (installed by its script, not a symlink) |
| `t3-gateway/` | **Stopped and disabled on forge since 2026-11-24 (#84):** nothing uses it any more (the PM and Claude's workers go through `t3-fleet-gateway/`). Let a sandboxed agent (a project-manager Boton) start and follow T3 Code workers in its own projects, `127.0.0.1:8768`, not public. One token per agent. See `t3-gateway/README.md`. | `~/.config/systemd/user/t3-gateway.service` |

On the Magoris server, not forge (system services, each deployed by its own script): `botons-server/` (Botons, the PM agents, since #83; see `botons-server/README.md`). The PM no longer uses `t3-gateway/`; nothing else did.

Setting up the Magoris server from scratch, in order (packages, Postgres, firewall, Tailscale, Caddy, each service, the backup, DNS): [`magoris/deploy/SERVER.md`](../magoris/deploy/SERVER.md). Its check that the server's unit files and Caddy config still match this repo: `magoris/deploy/magoris-server-files-check.sh`.

Keys never go here: they stay in `~/.config/ovs/secrets.env`. Which key lives where, names only: [SECRETS.md](SECRETS.md).

## Versions on the Magoris server

Four pieces of ours run on the Magoris server: Magoris, the hook relay, Botons and the fleet gateway. All four are deployed the same way, from a checkout on forge, each by its own script taking a commit of main only: `<script> [--dry-run] [<commit>]` makes a new release folder on the server, switches `current`, checks the piece came up and goes back by itself if not, and prints the line to go back by hand.

| Piece | Command |
| --- | --- |
| Magoris | `magoris/deploy/magoris-deploy.sh` |
| Hook relay | `services/hook-relay/hook-relay-deploy.sh` |
| Botons | `services/botons-server/botons-deploy.sh` |
| Fleet gateway | `services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh` |

Settings files without secrets (`hook-relay.toml`, `botons.env`, the fleet gateway's `config.json`) come with each release: the file in `/etc` is a link into `current`, so after a deploy it is the repo's at that commit, and it goes back with a go-back. Secrets are made once on the server and never touched by a deploy. Every version other than our own code (Botons, the fleet gateway's commit, Claude Code, Node, uv, Python) is pinned in [`versions.env`](../versions.env) at the root of the repo and nowhere else (the Node pin is for Botons and the fleet gateway; Magoris runs the server's own Node, see [SERVER.md](../magoris/deploy/SERVER.md)); the deploy scripts read it at the deployed commit, so changing what runs is a pull request on that file, then a deploy.

To see whether the server runs what is pinned, from a checkout of main on forge (it only reads; it exits 1 when anything differs or a service is down):

```sh
services/server-versions.sh
```

It prints one line per piece and per tool, pinned beside live. For Magoris and the relay, pinned is main on GitHub, and live agrees when the running commit is a commit of main and its folder holds main's code (Markdown and the deploy script left out). A commit that is not on main differs, even with the same code.

- Gateway setup: `cd telegram-mcp-gateway && uv sync`. New token: `./new-token.sh`. Checks: `.venv/bin/python -I check.py [url]` (31 checks, against the running gateway).
- Hook relay setup: `cd hook-relay && uv sync`. Checks: `.venv/bin/python -I check.py` (in-process, no network or keys). See `hook-relay/README.md`.
- Tuff backup: no setup beyond `TUFF_BACKUP_TOKEN`. Checks: `cd tuff-backup && python3 -I check.py` (23 checks, in-process).
- T3 gateway setup: `cd t3-gateway && uv sync`. New token: `./new-token.sh <agent>`. Checks: `.venv/bin/python -I check.py` (31 checks, in-process).
