#!/bin/sh
# The fleet gateway's door to T3 Code on this coding machine: open, close or show it. Run it on the machine
# itself (forge or the MacBook).
#
#   services/t3-fleet-gateway/fleet-machine-door.sh close    # bots start no new work here
#   services/t3-fleet-gateway/fleet-machine-door.sh open     # bots may use this machine again
#   services/t3-fleet-gateway/fleet-machine-door.sh status
#
# The door is `tailscale serve` on port 3774, which hands the tailnet's HTTPS to T3 Code on 127.0.0.1:3773.
# With it closed the gateway sees this machine as not reachable, and new work goes to the next machine that
# answers. T3 Code itself, its threads and your own use of it are not touched.
set -eu
PORT=3774
T3=http://127.0.0.1:3773
TAILSCALE=$(command -v tailscale || true)
[ -n "$TAILSCALE" ] || TAILSCALE=/usr/local/bin/tailscale
[ -x "$TAILSCALE" ] || { echo "fleet-machine-door: tailscale is not installed here" >&2; exit 1; }

# Whether the door is open. A status that cannot be read stops the script: it is never taken for "closed".
is_open() {
  served=$("$TAILSCALE" serve status 2>&1) || { echo "fleet-machine-door: cannot read tailscale serve status: $served" >&2; exit 1; }
  printf '%s\n' "$served" | grep -q ":$PORT "
}

case "${1:-}" in
  open)
    "$TAILSCALE" serve --bg --https="$PORT" "$T3" >/dev/null
    echo "open: the fleet gateway can reach T3 Code on this machine" ;;
  close)
    if is_open; then "$TAILSCALE" serve --https="$PORT" off >/dev/null; fi
    echo "closed: bots start no new work on this machine" ;;
  status)
    if is_open; then echo "open"; else echo "closed"; fi ;;
  *)
    echo "usage: fleet-machine-door.sh open|close|status" >&2; exit 2 ;;
esac
