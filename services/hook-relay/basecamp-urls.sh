#!/usr/bin/env bash
# Print the Basecamp webhook URLs: one line per client project in ~/.config/ovs/hook-relay.toml,
# its id, name and public payload URL (tab-separated). Used when creating the webhooks by hand.
# Reads only HOOK_RELAY_BASECAMP_SECRET from ~/.config/ovs/secrets.env. The URLs are secrets.
set -euo pipefail
DIR=/work/dev/ovs/ai-business-os/services/hook-relay
v=$(grep -E "^HOOK_RELAY_BASECAMP_SECRET=" /home/ovs/.config/ovs/secrets.env | tail -n1 | cut -d= -f2-) || true
if [[ $v == \"*\" || $v == \'*\' ]]; then v=${v:1:${#v}-2}; fi
exec env -i HOME="$HOME" PATH=/usr/bin:/bin \
  HOOK_RELAY_CONFIG=/home/ovs/.config/ovs/hook-relay.toml \
  HOOK_RELAY_BASECAMP_SECRET="$v" \
  "$DIR/.venv/bin/python" -I -m hook_relay.sources.basecamp_urls
