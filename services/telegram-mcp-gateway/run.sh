#!/usr/bin/env bash
# Start the read-only Telegram gateway for Ovi's Grok Bots on 127.0.0.1:8766.
# Folders (Ovi, 2026-11-03): AI Chats 2, MDC 3, RBP 6, IDW 7, DGS 8, Client Chats 9.
# Token: TELEGRAM_GATEWAY_TOKEN in ~/.config/ovs/secrets.env (make a new one with ./new-token.sh).
set -euo pipefail
DIR=/work/dev/ovs/ai-business-os/services/telegram-mcp-gateway
get() { grep -E "^$1=" /home/ovs/.config/ovs/secrets.env | tail -n1 | cut -d= -f2- | tr -d "\"'"; }
# Pass only what the gateway needs; never the Telegram keys or other secrets.
exec env -i HOME="$HOME" PATH=/usr/bin:/bin \
  GATEWAY_TOKEN="$(get TELEGRAM_GATEWAY_TOKEN)" \
  GATEWAY_FOLDER_IDS=2,3,6,7,8,9 \
  UPSTREAM_URL=http://127.0.0.1:8765/mcp \
  GATEWAY_PORT=8766 \
  "$DIR/.venv/bin/python" -I "$DIR/gateway.py"
