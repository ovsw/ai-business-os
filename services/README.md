# Services on forge

Systemd user services of the AI Business OS. These files are the source: the live unit paths are symlinks into the main checkout, `/work/dev/ovs/ai-business-os`, so a change merged to `main` and pulled there is the live version after `systemctl --user daemon-reload` and a restart of that service.

| Folder | Service | Live paths (symlinks) |
| --- | --- | --- |
| `telegram-mcp-gateway/` | Read-only, token-protected Telegram gateway for Ovi's Grok Bots, `127.0.0.1:8766`, public at `https://forge.skate-themis.ts.net/telegram/mcp` through Tailscale Funnel. It reads through the shared Telegram MCP server on `127.0.0.1:8765`, which stays in the ops repository (`/work/dev/ovs/ops/services/telegram-mcp/`). Moved here from the ops repository on 2026-11-10. | `~/.config/systemd/user/telegram-mcp-gateway.service` |

Keys never go here: they stay in `~/.config/ovs/secrets.env`.

- Gateway setup: `cd telegram-mcp-gateway && uv sync`. New token: `./new-token.sh`. Checks: `.venv/bin/python -I check.py [url]` (31 checks, against the running gateway).
