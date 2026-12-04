# AI Business OS (OVS-BOS)

Ovi's system of AI agents that runs OVS Websites, with Ovi as the decision maker. Lois, the Chief, keeps the business record current in Basecamp; project-manager agents run projects in Magoris and hand code to Claude Code workers on forge.

This page is the map: what runs today, where, and how it gets there. The decisions behind it are in [issue #1](https://github.com/ovsw/ai-business-os/issues/1) (the map of v1) and [#94](https://github.com/ovsw/ai-business-os/issues/94) (one repo for the whole system).

## The machines

| Machine | What it is | How our code gets there |
| --- | --- | --- |
| **forge** | Ovi's workstation (Arch Linux). Off overnight. | Systemd user units, each a link into the main checkout, `/work/dev/ovs/ai-business-os`. A change is live once merged to `main`, pulled there, and the unit restarted. That checkout is never worked in. |
| **The Magoris server** | `magoris`, `root@159.195.35.169`, Debian 13 at netcup. Always on. | Each piece by its own script, from a checkout on forge, a commit of `main` only: `<script> [--dry-run] [<commit>]` makes a release folder, switches to it, checks the piece came up and goes back by itself if not. |
| **Grok Bot** | xAI's hosted agent, where Lois runs. Not ours to deploy to. | Ovi pastes the texts from `prompts/lois/` by hand. |

## The pieces

| Piece | What it does | Machine | Folder in this repo | How it is deployed |
| --- | --- | --- | --- | --- |
| Lois | The Chief: reads every channel, keeps each client project's state in Basecamp, writes there as Lois, pings Ovi. | Grok Bot | [`prompts/lois/`](prompts/lois) | Pasted by Ovi ([its README](prompts/lois/README.md)) |
| Hook relay | Takes events from each source, filters them and wakes the agent they are for. One codebase, two copies: on forge for Lois's sources (Basecamp, Gmail, Telegram, Calendar, GitHub, Vercel, Stripe); on the server for Magoris's wake-ups of the agents. | both | [`services/hook-relay/`](services/hook-relay) | forge: link; server: `services/hook-relay/hook-relay-deploy.sh` |
| Magoris | Tasks, docs and chat for Ovi and the agents, at `https://app.magoris.com`. Started from Tuff 1.1.0, now our own. | server | [`magoris/`](magoris) | `magoris/deploy/magoris-deploy.sh` |
| Botons | Where the PM agents live: the STB-R PM, Lois's Boton, and Becky. Other people's software, pinned. | server | [`services/botons-server/`](services/botons-server); the PM's instructions in [`prompts/stb-r-pm/`](prompts/stb-r-pm) | `services/botons-server/botons-deploy.sh`; the instructions pasted into its app, checked with `services/botons-server/botons-prompts-check.sh` |
| Fleet gateway | One MCP address where the agents start T3 Code workers on forge. Other people's software, pinned. | server | [`services/t3-fleet-gateway/`](services/t3-fleet-gateway) | `services/t3-fleet-gateway/t3-fleet-gateway-deploy.sh` |
| Becky | The month-end paperwork Worker: each month gathers the documents for Maria, the accountant, into the month's Proton Drive folder and reports to Ovi, who checks and sends. | server (Botons) | [`prompts/becky/`](prompts/becky) | `services/botons-server/becky-botons.py`, checked with `services/botons-server/botons-prompts-check.sh` |
| Becky's file service | The one way Becky's documents reach Proton Drive: reads Gmail and Stripe, writes into the accountant's folder, never replaces or deletes. | server | [`services/becky-files/`](services/becky-files) | `services/becky-files/becky-files-deploy.sh` |
| Telegram gateway | Read-only, token-protected door to Ovi's Telegram for the Grok Bots. | forge | [`services/telegram-mcp-gateway/`](services/telegram-mcp-gateway) | link |
| Magoris backup | Every morning at 08:00, copies the whole server to forge: Magoris's database, uploads and settings, Botons, the fleet gateway's data. | forge | [`services/magoris/`](services/magoris) | link (a timer) |
| Tuff backup | Nightly copy of Tuff. Goes with Tuff (#81). | forge | [`services/tuff-backup/`](services/tuff-backup) | link (a timer) |
| Workers | Claude Code in T3 Code threads, started through the fleet gateway. Stock T3 Code, not from this repo. | forge | none | none |

Not ours, so not in this repo but pinned in [`versions.env`](versions.env): Botons, the fleet gateway, Claude Code, Node, uv and Python for the server, and Proton's `proton-drive` CLI. The Telegram MCP server the gateway reads through stays in `ovsw/ops`.

More detail:

- Per machine, with ports and addresses: [`services/README.md`](services/README.md).
- A new server from scratch, in order: [`magoris/deploy/SERVER.md`](magoris/deploy/SERVER.md). Its check that the server still matches the repo: `magoris/deploy/magoris-server-files-check.sh`. Pinned beside live: `services/server-versions.sh`.
- Which key lives where, names only: [`services/SECRETS.md`](services/SECRETS.md).
- Words: [`GLOSSARY.md`](GLOSSARY.md).

## What lives where

| Kind | Lives in |
| --- | --- |
| The system: what we wrote, Magoris included, plus everything needed to run it on both machines | this repo |
| Other people's software (Botons, fleet gateway, Telegram MCP, T3 Code, Claude Code) | no repo of ours; a pinned version in this repo |
| Not part of the system | their own repos: the `ovsw/t3code` fork (iPhone walk mode only; forge runs stock T3 Code), `ovsw/ovs-ai-workflow`, `ovsw/sally`, `ovsw/ops` (legacy; the Telegram MCP server stays there) |

No folders per machine: which machine a piece runs on is said here. A piece's run files (deploy script, units, settings) sit with its code. Secrets are never in the repo.

## Reference

Basecamp, Wiki project, folder "AI Business OS":

- [Briefing: agent orchestrator for a software factory](https://app.basecamp.com/6230954/buckets/47866787/documents/10486605588)
- [Reference: Anthropic's AI-native SDLC playbook](https://app.basecamp.com/6230954/buckets/47866787/documents/10486606005)
