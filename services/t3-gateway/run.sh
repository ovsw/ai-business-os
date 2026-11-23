#!/usr/bin/env bash
# Start the T3 gateway on 127.0.0.1:8768 (not public: only programs on forge reach it).
# Tokens: every T3_GATEWAY_TOKEN_<AGENT> line of ~/.config/ovs/secrets.env. Settings: ~/.config/ovs/t3-gateway.toml.
set -euo pipefail
DIR=/work/dev/ovs/ai-business-os/services/t3-gateway
# Pass only the gateway's own tokens; never other secrets. Quotes around a whole value are removed.
tokens=()
while IFS= read -r line; do
  name=${line%%=*}
  value=${line#*=}
  if [[ $value == \"*\" || $value == \'*\' ]]; then value=${value:1:${#value}-2}; fi
  tokens+=("$name=$value")
done < <(grep -E '^T3_GATEWAY_TOKEN_[A-Z0-9_]+=' /home/ovs/.config/ovs/secrets.env || true)
exec env -i HOME="$HOME" PATH=/usr/bin:/bin T3CODE_HOME=/work/dev/.t3 \
  T3_GATEWAY_CONFIG=/home/ovs/.config/ovs/t3-gateway.toml \
  T3_GATEWAY_STATE=/home/ovs/.local/state/t3-gateway/threads.json \
  T3_GATEWAY_PORT=8768 \
  "${tokens[@]}" \
  "$DIR/.venv/bin/python" -I "$DIR/gateway.py"
