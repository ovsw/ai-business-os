#!/usr/bin/env bash
# Make the gateway token of one agent and save it in ~/.config/ovs/secrets.env. Usage: ./new-token.sh stb-r-pm
# Prints the name of the line, never the token. An agent that has one keeps it: remove its line first to replace it.
set -euo pipefail
agent=${1:?usage: ./new-token.sh <agent name as in t3-gateway.toml>}
[[ $agent =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "an agent name is lower-case letters, digits and dashes" >&2; exit 2; }
name=T3_GATEWAY_TOKEN_$(printf '%s' "$agent" | tr 'a-z-' 'A-Z_')
file=/home/ovs/.config/ovs/secrets.env
if grep -qE "^$name=" "$file"; then echo "$name is already in $file" >&2; exit 1; fi
umask 077
# A file whose last line has no line end would get the new line glued onto it: end it first.
if [[ -s $file && -n $(tail -c1 "$file") ]]; then printf '\n' >> "$file"; fi
printf '%s=%s\n' "$name" "$(/usr/bin/python3 -I -c 'import secrets; print(secrets.token_urlsafe(32))')" >> "$file"
echo "saved $name in $file; restart the gateway: systemctl --user restart t3-gateway"
