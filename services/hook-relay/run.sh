#!/usr/bin/env bash
# Start the hook relay on 127.0.0.1:8767. Public later under a path of the Tailscale Funnel on forge.
# Secrets: HOOK_RELAY_* in ~/.config/ovs/secrets.env. Settings: ~/.config/ovs/hook-relay.toml.
set -euo pipefail
DIR=/work/dev/ovs/ai-business-os/services/hook-relay
# Value of a key; only quotes around the whole value are removed, quotes inside it stay.
get() {
  local v
  v=$(grep -E "^$1=" /home/ovs/.config/ovs/secrets.env | tail -n1 | cut -d= -f2-) || true
  if [[ $v == \"*\" || $v == \'*\' ]]; then v=${v:1:${#v}-2}; fi
  printf '%s' "$v"
}
# Pass only what the relay needs; never other secrets. A missing key is passed empty:
# that source is then "not configured" and drops its events.
exec env -i HOME="$HOME" PATH=/usr/bin:/bin \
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
  "$DIR/.venv/bin/python" -I -m hook_relay
