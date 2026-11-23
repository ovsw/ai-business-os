# T3 gateway

Lets a sandboxed agent, such as a project-manager Boton, start and follow T3 Code workers. An MCP server on `127.0.0.1:8768`; not public.

## Why

A Boton with Workspace access runs sandboxed and cannot run `t3`. Giving it Full computer access would let it do anything on forge. This gateway runs outside the sandbox and offers one narrow thing: workers in the agent's own projects.

## What an agent can do

| Tool | What |
| --- | --- |
| `start_worker` | Start a T3 Code thread in one of its projects, with a brief. Always in a new git worktree made from `base` (default `main`), never in the project folder. |
| `message_worker` | Send a follow-up to a worker it started. |
| `read_worker` | The worker's state, branch, pull requests and its latest messages (1 to 10). |
| `list_workers` | The workers it started, newest first. |

## What it cannot do

- Reach a project that is not in its `projects`, or a thread it did not start through the gateway (other agents', or Ovi's own).
- Run a command, read a file, or see paths and models: answers carry the thread's state, branch, link and pull requests only.
- Run more than `max_running` workers at once (default 3): a start, or a message that would wake a finished worker, is refused at the limit.
- Keep the workers of a project that was taken from it: they go out of reach with the project.
- Send a brief over 20,000 characters.

The worker itself is an ordinary T3 Code thread with that project's usual access. What the gateway limits is which projects get one and who may talk to it.

## Setup

1. `cd services/t3-gateway && uv sync`
2. `~/.config/ovs/t3-gateway.toml`, one table per agent (see `config.example.toml`):
   ```toml
   [agents.stb-r-pm]
   projects = ["/work/dev/stb/setebaidservices.org-2026"]
   ```
3. `./new-token.sh stb-r-pm` saves `T3_GATEWAY_TOKEN_STB_R_PM` in `~/.config/ovs/secrets.env`. An agent with no token is not served.
4. The systemd user unit, a symlink into the main checkout:
   ```sh
   ln -s /work/dev/ovs/ai-business-os/services/t3-gateway/t3-gateway.service ~/.config/systemd/user/
   systemctl --user daemon-reload && systemctl --user enable --now t3-gateway
   ```
5. In Botons: Settings, Connect a service, a URL with an API key: name `t3`, URL `http://127.0.0.1:8768/mcp`, the agent's token as the key; then tick the Boton.

State: `~/.local/state/t3-gateway/threads.json`, the threads each agent started. The log (journald) names the agent, the tool and the thread; never a brief or a token.

## Run and check

```sh
.venv/bin/python -I check.py     # 29 checks with a made-up T3 Code: no keys, no real thread
./run.sh                          # the gateway itself
```
