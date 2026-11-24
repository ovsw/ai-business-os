#!/bin/sh
# Renew a bot's fleet gateway token, run on forge:
#
#   fleet-gateway-token-rotate.sh <client id> <ENV_VAR>
#   fleet-gateway-token-rotate.sh QBmJo4Ei5IiZvoba T3_FLEET_GATEWAY_TOKEN_STB_R_PM
#
# Asks the gateway on the server for a replacement token for the same client (same machines, same
# project allowlist), valid TTL (default 90d), and writes it over the <ENV_VAR> line of the secrets
# file. The old token keeps working for OVERLAP (default 7d) so whatever still holds it has time to
# take the new one. The token is never printed.
set -eu
CLIENT="${1:?usage: fleet-gateway-token-rotate.sh <client id> <ENV_VAR>}"
VAR="${2:?usage: fleet-gateway-token-rotate.sh <client id> <ENV_VAR>}"
SERVER="${SERVER:-root@159.195.35.169}"
SECRETS="${SECRETS_FILE:-$HOME/.config/ovs/secrets.env}"
TTL="${TTL:-90d}"
OVERLAP="${OVERLAP:-7d}"
case "$CLIENT$VAR" in *[!A-Za-z0-9_-]*) echo "client id and variable name: letters, digits, _ and - only" >&2; exit 2;; esac
umask 077
[ -r "$SECRETS" ] && [ -w "$SECRETS" ] || { echo "cannot read and write $SECRETS; nothing rotated" >&2; exit 1; }

# The client's newest unrevoked token is the one to replace.
token_id=$(ssh "$SERVER" "t3-fleet-gateway clients tokens $CLIENT" | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const rows = JSON.parse(s).filter((t) => !t.revoked && (t.expiresAt === null || t.expiresAt > Date.now()))
      .sort((a, b) => b.createdAt - a.createdAt);
    if (!rows[0]) { console.error("no working token for that client"); process.exit(1); }
    process.stdout.write(rows[0].id);
  });')

out=$(ssh "$SERVER" "t3-fleet-gateway clients rotate $CLIENT --token-id $token_id --overlap $OVERLAP --ttl $TTL")
token=$(printf '%s\n' "$out" | sed -n 2p)
case "$token" in ""|*[!A-Za-z0-9_-]*) echo "unexpected answer from the gateway; nothing saved. Check: t3-fleet-gateway clients tokens $CLIENT" >&2; exit 1;; esac

tmp="$SECRETS.tmp.$$"
# grep answers 1 when no other line is left; anything above 1 means the file could not be read, and
# then nothing may replace it.
rc=0
grep -v "^$VAR=" "$SECRETS" > "$tmp" || rc=$?
if [ "$rc" -gt 1 ]; then
  rm -f "$tmp"
  echo "could not read $SECRETS; nothing saved. The new token is not stored anywhere: rotate again." >&2
  exit 1
fi
printf '%s=%s\n' "$VAR" "$token" >> "$tmp"
chmod 600 "$tmp"
mv "$tmp" "$SECRETS"
unset token
printf '%s\n' "$out" | sed -n 1p | sed 's/ This is the only time.*//'
echo "saved as $VAR in $SECRETS; the old token ($token_id) stops working in $OVERLAP."
echo "Also update every other copy (the server's secrets once Botons runs there)."
