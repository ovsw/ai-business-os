#!/usr/bin/env bash
# Make a new gateway token, store it in secrets.env and restart the gateway. The old token stops working.
# The token is not printed. Show it in your own terminal with:
#   grep ^TELEGRAM_GATEWAY_TOKEN= ~/.config/ovs/secrets.env | cut -d= -f2-
set -euo pipefail
umask 077
SECRETS=/home/ovs/.config/ovs/secrets.env
TOKEN=$(python3 -c 'import secrets; print(secrets.token_urlsafe(32))')
sed -i '/^TELEGRAM_GATEWAY_TOKEN=/d' "$SECRETS"
echo "TELEGRAM_GATEWAY_TOKEN=$TOKEN" >> "$SECRETS"
if ! systemctl --user restart telegram-mcp-gateway.service; then
  echo "New token stored in $SECRETS, but the gateway did not restart, so the OLD token may still work." >&2
  echo "Fix the service, then run: systemctl --user restart telegram-mcp-gateway.service" >&2
  exit 1
fi
echo "New token stored in $SECRETS and the gateway restarted. Put it in the Grok Bot connector as: Authorization: Bearer <token>"
