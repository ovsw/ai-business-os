"""T3 gateway: lets a sandboxed agent (a Boton) start and follow T3 Code worker threads.

An MCP server on 127.0.0.1. Every request needs `Authorization: Bearer <token>`; the token
says which agent is calling. An agent reaches only the projects its entry in the settings
file lists, and only the threads it started through this gateway.

Tools:
  start_worker    start a T3 Code thread in one of the agent's projects, always in a new git
                  worktree, never in the project folder itself
  message_worker  send a follow-up to a worker the agent started
  read_worker     the worker's state, branch, pull requests and its latest messages
  list_workers    the workers the agent started, newest first

Why it exists: a Boton with Workspace access runs sandboxed and cannot run `t3` itself. This
gateway runs outside the sandbox and offers that one narrow thing. It gives no shell, no file
access and no thread it did not start.

Settings: T3_GATEWAY_CONFIG, a TOML file:

  [agents.stb-r-pm]
  projects = ["/work/dev/stb/setebaidservices.org-2026"]
  max_running = 3          # optional, default 3: workers at work at once

Tokens: the lines T3_GATEWAY_TOKEN_<AGENT>=<token> of the file T3_GATEWAY_SECRETS, the agent's
name in capitals with "_" for "-" (T3_GATEWAY_TOKEN_STB_R_PM). The gateway reads them from the
file itself, so they are never in a command line or in the environment T3 Code is started
with. An agent with no token is not served.

State: T3_GATEWAY_STATE, a JSON file of the threads each agent started.
The log names the agent, the tool and the thread; never a message or a token.
"""

import asyncio
import contextlib
import hmac
import json
import logging
import os
import re
import tomllib
from pathlib import Path

import uvicorn
from mcp import types
from mcp.server.lowlevel import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.applications import Starlette
from starlette.responses import JSONResponse
from starlette.routing import Route

log = logging.getLogger("t3-gateway")

T3 = os.environ.get("T3_GATEWAY_T3", "/home/ovs/.t3/bin/t3")
MESSAGE_MAX = 20_000  # characters of one message to a worker
REPLY_MAX = 6_000  # characters of one worker message handed back
AGENT_NAME = re.compile(r"[a-z0-9][a-z0-9-]{0,62}")
THREAD_ID = re.compile(r"(?:[a-z0-9]{1,16}:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")  # T3 Code prefixes ids by origin, as in mcp:<uuid>
GIT_REF = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,120}")
RUNNING = ("running", "starting", "queued", "active", "working")


def agent_of(agents: dict[str, dict], header: bytes) -> str | None:
    """The agent whose token is in this Authorization header."""
    return next((n for n, a in agents.items() if hmac.compare_digest(header, b"Bearer " + a["token"].encode())), None)


def read_tokens(path: Path) -> dict[str, str]:
    """The T3_GATEWAY_TOKEN_* lines of a secrets file; quotes around a whole value are removed."""
    tokens = {}
    for line in path.read_text().splitlines() if path.is_file() else []:
        name, found, value = line.partition("=")
        if found and re.fullmatch(r"T3_GATEWAY_TOKEN_[A-Z0-9_]+", name):
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            tokens[name] = value
    return tokens


def load_agents(path: Path, env) -> dict[str, dict]:
    """The agents of the settings file that have a token: name -> projects, max_running, token."""
    data = tomllib.loads(path.read_text()) if path.is_file() else {}
    agents = {}
    for name, entry in (data.get("agents") or {}).items():
        if not AGENT_NAME.fullmatch(name) or not isinstance(entry, dict):
            raise ValueError(f"[agents.{name}]: a name is lower-case letters, digits and dashes, with a table under it")
        projects = entry.get("projects")
        if not isinstance(projects, list) or not projects or not all(isinstance(p, str) and p.startswith("/") for p in projects):
            raise ValueError(f"[agents.{name}] projects must be a list of full paths")
        limit = entry.get("max_running", 3)
        if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1:
            raise ValueError(f"[agents.{name}] max_running must be a whole number, 1 or more")
        token = (env.get("T3_GATEWAY_TOKEN_" + name.upper().replace("-", "_")) or "").strip()
        if token:
            agents[name] = {"projects": [str(Path(p)) for p in projects], "max_running": limit, "token": token}
        else:
            log.warning("agent=%s has no token and is not served", name)
    return agents


class Threads:
    """The threads each agent started, in one JSON file: {agent: [{thread, project, title}]}."""

    def __init__(self, path: Path):
        self.path = path
        self.data: dict[str, list[dict]] = json.loads(path.read_text()) if path.is_file() else {}

    def add(self, agent: str, thread: str, project: str, title: str) -> None:
        """Remember a started worker. If the file cannot be written it stays in memory, and the next save writes it."""
        self.data.setdefault(agent, []).insert(0, {"thread": thread, "project": project, "title": title})
        try:
            self.save()
        except OSError as error:
            log.warning("worker kept in memory only agent=%s thread=%s error=%s", agent, thread, type(error).__name__)

    def save(self) -> None:
        """Write the file. Called before a worker is started too: one that could not be remembered must not start."""
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.unlink(missing_ok=True)
        with os.fdopen(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as out:  # never readable by others
            out.write(json.dumps(self.data, indent=1))
        tmp.replace(self.path)

    def of(self, agent: str, projects: list[str]) -> list[dict]:
        """The agent's threads in the projects it has now: a project taken from it takes its threads along."""
        return [row for row in self.data.get(agent, []) if row["project"] in projects]


async def t3(*args: str, stdin: str | None = None) -> dict | list:
    """Run `t3 thread …  --json` and return what it printed. A failure raises with t3's own words."""
    try:
        process = await asyncio.create_subprocess_exec(
            T3, "thread", *args, "--json",
            stdin=asyncio.subprocess.PIPE if stdin is not None else asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            env={k: v for k, v in os.environ.items() if not k.startswith("T3_GATEWAY_")},  # nothing of the gateway's
        )
    except OSError:
        raise ValueError("T3 Code could not be started on this machine.") from None
    try:
        out, err = await asyncio.wait_for(process.communicate(stdin.encode() if stdin is not None else None), timeout=120)
    except TimeoutError:
        process.kill()
        raise ValueError("T3 Code did not answer in two minutes.") from None
    if process.returncode != 0:
        raise ValueError("T3 Code refused: " + (err.decode(errors="replace").strip() or out.decode(errors="replace").strip())[:500])
    try:
        return json.loads(out)
    except ValueError:
        raise ValueError("T3 Code answered with something that is not JSON.") from None


def summary(thread: dict) -> dict:
    """What an agent needs to know about a worker; nothing about other threads or the machine."""
    keep = ("threadId", "title", "status", "branch", "link", "pullRequests", "openPullRequestCount", "pendingRequestCount",
            "createdAt", "updatedAt")
    return {k: thread.get(k) for k in keep if k in thread}


def build(agents: dict[str, dict], threads: Threads, run=t3):
    """The ASGI app. `run` stands in for t3 in the checks."""
    server = Server(
        "t3-gateway",
        instructions=(
            "Start and follow T3 Code workers: coding agents that work in their own git worktree of one of your "
            "projects. Give a worker a complete brief: it knows nothing of your conversation. Tell it where to report "
            "(for example a comment on the task), then read_worker to see how it went."
        ),
    )

    def caller() -> str:
        """The agent of the request at hand, from its own header: each request stands alone."""
        header = server.request_context.request.headers.get("authorization", "")
        agent = agent_of(agents, header.encode())
        if agent is None:
            raise ValueError("unauthorized")
        return agent

    def tool(name: str, description: str, properties: dict, required: list[str]) -> types.Tool:
        return types.Tool(name=name, description=description,
                          inputSchema={"type": "object", "properties": properties, "required": required, "additionalProperties": False})

    @server.list_tools()
    async def list_tools() -> list[types.Tool]:
        projects = agents[caller()]["projects"]
        return [
            tool("start_worker",
                 "Start a T3 Code worker on a task. It works in a new git worktree made from `base`, on a new branch. "
                 f"Your projects: {', '.join(projects)}. Returns the worker's thread id.",
                 {"project": {"type": "string", "description": "Full path of one of your projects."},
                  "title": {"type": "string", "description": "Short title, such as the task's handle and name."},
                  "message": {"type": "string", "description": "The whole brief: what to do, how to check it, where to report."},
                  "base": {"type": "string", "description": "Branch the worktree starts from. Default: main."},
                  "branch": {"type": "string", "description": "Name of the new branch. Default: T3 Code picks one."}},
                 ["project", "title", "message"]),
            tool("message_worker", "Send a follow-up to a worker you started. A busy worker gets it as its next turn.",
                 {"thread": {"type": "string"}, "message": {"type": "string"}}, ["thread", "message"]),
            tool("read_worker", "A worker you started: its state, branch, pull requests and latest messages.",
                 {"thread": {"type": "string"}, "messages": {"type": "integer", "description": "How many of the latest messages, 1 to 10. Default 3."}},
                 ["thread"]),
            tool("list_workers", "The workers you started, newest first, with their state.", {}, []),
        ]

    locks: dict[str, asyncio.Lock] = {}

    def mine(agent: str) -> list[dict]:
        return threads.of(agent, agents[agent]["projects"])

    def own_thread(agent: str, arguments: dict) -> str:
        thread = arguments.get("thread")
        owned = isinstance(thread, str) and THREAD_ID.fullmatch(thread) and any(row["thread"] == thread for row in mine(agent))
        if not owned:
            log.warning("refused agent=%s reason=not its thread", agent)
            raise ValueError("That is not a worker you started. list_workers shows yours.")
        return thread

    def text_of(arguments: dict, key: str, limit: int) -> str:
        value = arguments.get(key)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"{key} is needed.")
        if len(value) > limit:
            raise ValueError(f"{key} is over {limit} characters.")
        return value

    async def states(agent: str) -> list[dict]:
        """The agent's threads with their state, read from T3 Code project by project."""
        order = [row["thread"] for row in mine(agent)]
        rows = []
        for project in sorted({row["project"] for row in mine(agent)}):
            listed = await run("list", "--project", project)
            rows += [summary(t) for t in listed if t.get("threadId") in order]
        return sorted(rows, key=lambda r: order.index(r["threadId"]))

    async def room_for_one_more(agent: str, besides: str | None = None) -> None:
        """Refuse when the agent's workers at work are at its limit. `besides`: a worker already counted."""
        running = [r for r in await states(agent) if r.get("status") in RUNNING]
        if besides is not None and any(r["threadId"] == besides for r in running):
            return  # a busy worker keeps the slot it has; the message waits its turn
        if len(running) >= agents[agent]["max_running"]:
            raise ValueError(f"{len(running)} of your workers are still at work, which is the limit. Wait for one to finish.")

    @server.call_tool()
    async def call_tool(name: str, arguments: dict) -> dict:
        agent = caller()
        settings = agents[agent]
        if name == "start_worker":
            project = str(Path(text_of(arguments, "project", 500)))
            if project not in settings["projects"]:
                log.warning("refused agent=%s tool=start_worker reason=project not listed", agent)
                raise ValueError("That project is not yours. Yours: " + ", ".join(settings["projects"]))
            title = text_of(arguments, "title", 200).replace("\n", " ")
            message = text_of(arguments, "message", MESSAGE_MAX)
            base = arguments.get("base") or "main"
            branch = arguments.get("branch")
            for label, ref in (("base", base), ("branch", branch)):
                if ref is not None and (not isinstance(ref, str) or not GIT_REF.fullmatch(ref) or ".." in ref):
                    raise ValueError(f"{label} is not a branch name.")
            args = ["start", project, "-", "--title", title, "--worktree", base] + (["--branch", branch] if branch else [])
            async with locks.setdefault(agent, asyncio.Lock()):  # the count, the start and the note: one at a time
                await room_for_one_more(agent)
                try:
                    threads.save()
                except OSError:
                    raise ValueError("The gateway cannot write its list of workers, so it started none.") from None
                started = await run(*args, stdin=message)
                thread = started.get("threadId") if isinstance(started, dict) else None
                if not isinstance(thread, str) or not THREAD_ID.fullmatch(thread):
                    raise ValueError("T3 Code started something but gave no thread id.")
                threads.add(agent, thread, project, title)
            log.info("started agent=%s thread=%s", agent, thread)
            return {"thread": thread, "link": started.get("link")}
        if name == "message_worker":
            thread = own_thread(agent, arguments)
            message = text_of(arguments, "message", MESSAGE_MAX)
            async with locks.setdefault(agent, asyncio.Lock()):
                await room_for_one_more(agent, besides=thread)  # a message wakes a worker that had finished
                await run("send", thread, "-", stdin=message)
            log.info("messaged agent=%s thread=%s", agent, thread)
            return {"sent": True}
        if name == "read_worker":
            thread = own_thread(agent, arguments)
            count = arguments.get("messages", 3)
            if isinstance(count, bool) or not isinstance(count, int) or not 1 <= count <= 10:
                raise ValueError("messages is a whole number from 1 to 10.")
            shown = await run("show", thread, "--messages", str(count))
            log.info("read agent=%s thread=%s", agent, thread)
            messages = [{"role": m.get("role"), "text": str(m.get("text") or "")[-REPLY_MAX:]} for m in shown.get("messages") or []]
            return {"worker": summary(shown.get("thread") or {}), "messages": messages, "error": shown.get("error")}
        if name == "list_workers":
            return {"workers": await states(agent)}
        raise ValueError(f"Tool {name} is not available through this gateway.")

    session_manager = StreamableHTTPSessionManager(app=server, stateless=True, json_response=True)

    class McpEndpoint:
        async def __call__(self, scope, receive, send):
            await session_manager.handle_request(scope, receive, send)

    @contextlib.asynccontextmanager
    async def lifespan(_app):
        async with session_manager.run():
            yield

    inner = Starlette(routes=[Route("/mcp", endpoint=McpEndpoint())], lifespan=lifespan)

    async def app(scope, receive, send):
        if scope["type"] == "http" and agent_of(agents, dict(scope["headers"]).get(b"authorization", b"")) is None:
            await JSONResponse({"error": "unauthorized"}, status_code=401)(scope, receive, send)
            return
        await inner(scope, receive, send)

    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    logging.getLogger("mcp").setLevel(logging.ERROR)  # its warnings quote the arguments of a call it rejects: a brief
    secrets = read_tokens(Path(os.environ["T3_GATEWAY_SECRETS"]).expanduser())
    served = load_agents(Path(os.environ["T3_GATEWAY_CONFIG"]).expanduser(), secrets)
    state = Threads(Path(os.environ["T3_GATEWAY_STATE"]).expanduser())
    log.info("serving agents=%s", ",".join(sorted(served)) or "none")
    uvicorn.run(build(served, state), host="127.0.0.1", port=int(os.environ.get("T3_GATEWAY_PORT", "8768")),
                access_log=False)
