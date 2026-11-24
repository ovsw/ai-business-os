#!/usr/bin/env bash
# Start the hook relay on forge, 127.0.0.1:8767, public under /hooks of the Tailscale Funnel on forge.
# (The Magoris source runs on the Magoris server instead: server/ and hook-relay-deploy.sh.)
# Secrets: HOOK_RELAY_* in ~/.config/ovs/secrets.env. Settings: ~/.config/ovs/hook-relay.toml.
set -euo pipefail
# The folder this script is in, so a worktree's run.sh runs that worktree's code.
DIR=$(dirname "$(readlink -f "$0")")
# Value of a key; only quotes around the whole value are removed, quotes inside it stay.
get() {
  local v
  v=$(grep -E "^$1=" /home/ovs/.config/ovs/secrets.env | tail -n1 | cut -d= -f2-) || true
  if [[ $v == \"*\" || $v == \'*\' ]]; then v=${v:1:${#v}-2}; fi
  printf '%s' "$v"
}
# The Tuff token of each agent whose mentions the relay rewrites: every HOOK_RELAY_TUFF_TOKEN_<NAME> line.
tuff_tokens=()
while IFS= read -r name; do
  tuff_tokens+=("$name=$(get "$name")")
done < <(grep -oE '^HOOK_RELAY_TUFF_TOKEN_[A-Z0-9_]+' /home/ovs/.config/ovs/secrets.env | sort -u)
# Pass only what the relay needs; never other secrets. A missing key is passed empty:
# that source is then "not configured" and drops its events.
# XDG_RUNTIME_DIR and DBUS_SESSION_BUS_ADDRESS (not secrets) let gws reach the keyring that holds its key.
exec env -i HOME="$HOME" PATH=/usr/bin:/bin \
  XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" \
  HOOK_RELAY_CONFIG=/home/ovs/.config/ovs/hook-relay.toml \
  HOOK_RELAY_PORT=8767 \
  HOOK_RELAY_HEALTH_TOKEN="$(get HOOK_RELAY_HEALTH_TOKEN)" \
  HOOK_RELAY_GENERIC_SEGMENT="$(get HOOK_RELAY_GENERIC_SEGMENT)" \
  HOOK_RELAY_TEST_ROUTINE_URL="$(get HOOK_RELAY_TEST_ROUTINE_URL)" \
  HOOK_RELAY_TEST_ROUTINE_KEY="$(get HOOK_RELAY_TEST_ROUTINE_KEY)" \
  HOOK_RELAY_BASECAMP_SECRET="$(get HOOK_RELAY_BASECAMP_SECRET)" \
  HOOK_RELAY_BASECAMP_ROUTINE_URL="$(get HOOK_RELAY_BASECAMP_ROUTINE_URL)" \
  HOOK_RELAY_BASECAMP_ROUTINE_KEY="$(get HOOK_RELAY_BASECAMP_ROUTINE_KEY)" \
  HOOK_RELAY_GITHUB_SECRET="$(get HOOK_RELAY_GITHUB_SECRET)" \
  HOOK_RELAY_GITHUB_ROUTINE_URL="$(get HOOK_RELAY_GITHUB_ROUTINE_URL)" \
  HOOK_RELAY_GITHUB_ROUTINE_KEY="$(get HOOK_RELAY_GITHUB_ROUTINE_KEY)" \
  HOOK_RELAY_VERCEL_SECRET="$(get HOOK_RELAY_VERCEL_SECRET)" \
  HOOK_RELAY_VERCEL_SECRET_2="$(get HOOK_RELAY_VERCEL_SECRET_2)" \
  HOOK_RELAY_VERCEL_ROUTINE_URL="$(get HOOK_RELAY_VERCEL_ROUTINE_URL)" \
  HOOK_RELAY_VERCEL_ROUTINE_KEY="$(get HOOK_RELAY_VERCEL_ROUTINE_KEY)" \
  HOOK_RELAY_STRIPE_SECRET="$(get HOOK_RELAY_STRIPE_SECRET)" \
  HOOK_RELAY_STRIPE_ROUTINE_URL="$(get HOOK_RELAY_STRIPE_ROUTINE_URL)" \
  HOOK_RELAY_STRIPE_ROUTINE_KEY="$(get HOOK_RELAY_STRIPE_ROUTINE_KEY)" \
  HOOK_RELAY_GMAIL_SEGMENT="$(get HOOK_RELAY_GMAIL_SEGMENT)" \
  HOOK_RELAY_GMAIL_TOPIC="$(get HOOK_RELAY_GMAIL_TOPIC)" \
  HOOK_RELAY_GMAIL_ROUTINE_URL="$(get HOOK_RELAY_GMAIL_ROUTINE_URL)" \
  HOOK_RELAY_GMAIL_ROUTINE_KEY="$(get HOOK_RELAY_GMAIL_ROUTINE_KEY)" \
  HOOK_RELAY_TELEGRAM_ROUTINE_URL="$(get HOOK_RELAY_TELEGRAM_ROUTINE_URL)" \
  HOOK_RELAY_TELEGRAM_ROUTINE_KEY="$(get HOOK_RELAY_TELEGRAM_ROUTINE_KEY)" \
  TELEGRAM_GATEWAY_TOKEN="$(get TELEGRAM_GATEWAY_TOKEN)" \
  HOOK_RELAY_CALENDAR_SEGMENT="$(get HOOK_RELAY_CALENDAR_SEGMENT)" \
  HOOK_RELAY_CALENDAR_CHANNEL_TOKEN="$(get HOOK_RELAY_CALENDAR_CHANNEL_TOKEN)" \
  HOOK_RELAY_CALENDAR_ROUTINE_URL="$(get HOOK_RELAY_CALENDAR_ROUTINE_URL)" \
  HOOK_RELAY_CALENDAR_ROUTINE_KEY="$(get HOOK_RELAY_CALENDAR_ROUTINE_KEY)" \
  HOOK_RELAY_TUFF_SECRET="$(get HOOK_RELAY_TUFF_SECRET)" \
  HOOK_RELAY_TUFF_ROUTINE_URL="$(get HOOK_RELAY_TUFF_ROUTINE_URL)" \
  HOOK_RELAY_TUFF_ROUTINE_KEY="$(get HOOK_RELAY_TUFF_ROUTINE_KEY)" \
  "${tuff_tokens[@]}" \
  "$DIR/.venv/bin/python" -I -m hook_relay
