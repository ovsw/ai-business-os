#!/bin/sh
# Forced command for the fleet gateway's SSH key on a coding machine reached over plain sshd (the
# MacBook). In that machine's ~/.ssh/authorized_keys:
#
#   command="$HOME/.local/bin/t3-pairing-only.sh",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 AAAA... t3-fleet-gateway@magoris
#
# (write the real path in place of $HOME). The gateway can then mint a T3 pairing code and read the
# t3 version, and nothing else: no shell, no other command.
T3="${T3_BIN:-$HOME/.t3/bin/t3}"
case "$SSH_ORIGINAL_COMMAND" in
  "t3 auth pairing create --ttl 5m --label t3-fleet-gateway --json")
    exec "$T3" auth pairing create --ttl 5m --label t3-fleet-gateway --json ;;
  "t3 --version")
    exec "$T3" --version ;;
  *)
    echo "t3-pairing-only: only T3 pairing is allowed over this key" >&2
    exit 1 ;;
esac
