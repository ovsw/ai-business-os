#!/usr/bin/env bash
# Start the T3 gateway on 127.0.0.1:8768 (not public: only programs on forge reach it).
# Tokens: the T3_GATEWAY_TOKEN_<AGENT> lines of ~/.config/ovs/secrets.env, which the gateway reads itself, so no
# token is ever in a command line. Settings: ~/.config/ovs/t3-gateway.toml.
set -euo pipefail
DIR=/work/dev/ovs/ai-business-os/services/t3-gateway
exec env -i HOME="$HOME" PATH=/usr/bin:/bin T3CODE_HOME=/work/dev/.t3 \
  T3_GATEWAY_CONFIG=/home/ovs/.config/ovs/t3-gateway.toml \
  T3_GATEWAY_SECRETS=/home/ovs/.config/ovs/secrets.env \
  T3_GATEWAY_STATE=/home/ovs/.local/state/t3-gateway/threads.json \
  T3_GATEWAY_PORT=8768 \
  "$DIR/.venv/bin/python" -I "$DIR/gateway.py"
