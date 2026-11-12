#!/usr/bin/env bash
# Hand a Basecamp project to the relay in one go: add it to ~/.config/ovs/hook-relay.toml, restart
# the relay (once its queue is empty), create the project's webhook in Basecamp, and put the
# handover message for Lois on the clipboard. Safe to run again: done steps are skipped.
#   basecamp-add-project.sh <Basecamp project id, or any Basecamp link inside the project>
# Reads only HOOK_RELAY_BASECAMP_SECRET and HOOK_RELAY_HEALTH_TOKEN from ~/.config/ovs/secrets.env;
# the basecamp command uses your own sign-in. The webhook URL is never printed.
set -euo pipefail
DIR=/work/dev/ovs/ai-business-os/services/hook-relay
get() {
  local v
  v=$(grep -E "^$1=" /home/ovs/.config/ovs/secrets.env | tail -n1 | cut -d= -f2-) || true
  if [[ $v == \"*\" || $v == \'*\' ]]; then v=${v:1:${#v}-2}; fi
  printf '%s' "$v"
}
exec env -i HOME="$HOME" PATH="$HOME/.local/bin:/usr/bin:/bin" \
  XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-}" DBUS_SESSION_BUS_ADDRESS="${DBUS_SESSION_BUS_ADDRESS:-}" \
  WAYLAND_DISPLAY="${WAYLAND_DISPLAY:-}" \
  HOOK_RELAY_CONFIG=/home/ovs/.config/ovs/hook-relay.toml \
  HOOK_RELAY_PORT=8767 \
  HOOK_RELAY_BASECAMP_SECRET="$(get HOOK_RELAY_BASECAMP_SECRET)" \
  HOOK_RELAY_HEALTH_TOKEN="$(get HOOK_RELAY_HEALTH_TOKEN)" \
  "$DIR/.venv/bin/python" -I -m hook_relay.sources.basecamp_add "$@"
