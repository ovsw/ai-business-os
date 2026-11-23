"""Checks for gateway.py with a made-up T3 Code: no network beyond a local port, no keys, no real thread.

Run: .venv/bin/python -I check.py   (one line per check, exits 0 when all pass)
"""

import asyncio
import contextlib
import json
import logging
import sys
import tempfile
from pathlib import Path

import httpx
import uvicorn
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gateway

PM, OTHER = "tk-fixture-pm-91c0", "tk-fixture-other-4e7a"
SITE, ELSE = "/srv/fixture/site", "/srv/fixture/elsewhere"
BRIEF = "Fixture brief Heron-5512"
results = []


def check(name, ok, detail=""):
    results.append(bool(ok))
    print(("ok   " if ok else "FAIL ") + name + (f"  [{detail}]" if detail and not ok else ""))


class FakeT3:
    """Stands in for `t3 thread`: remembers what it was asked and keeps threads per project."""

    def __init__(self):
        self.calls: list[tuple] = []
        self.threads: dict[str, dict] = {}
        self.fail = False

    async def __call__(self, *args, stdin=None):
        self.calls.append((args, stdin))
        if self.fail:
            raise ValueError("T3 Code refused: fixture failure")
        if args[0] == "start":
            thread = f"mcp:00000000-0000-4000-8000-{len(self.threads) + 1:012d}"
            self.threads[thread] = {"threadId": thread, "project": args[1], "title": args[args.index("--title") + 1],
                                    "status": "running", "branch": "t3/fixture", "link": f"https://t3.example.test/{thread}",
                                    "worktreePath": "/secret/path", "model": "fixture-model"}
            return {"threadId": thread, "link": self.threads[thread]["link"]}
        if args[0] == "list":
            return [t for t in self.threads.values() if t["project"] == args[2]]
        if args[0] == "show":
            return {"thread": self.threads[args[1]], "messages": [{"role": "assistant", "runId": "r", "text": "x" * 9000 + "done"}], "error": None}
        return {}


@contextlib.asynccontextmanager
async def serve(app):
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_config=None, access_log=False))
    task = asyncio.create_task(server.serve())
    while not server.started:
        if task.done():
            raise RuntimeError("server did not start")
        await asyncio.sleep(0.01)
    try:
        yield f"http://127.0.0.1:{server.servers[0].sockets[0].getsockname()[1]}/mcp"
    finally:
        server.should_exit = True
        await task


async def call(url, token, name, arguments=None):
    """(result as a dict, None) or (None, the error text)."""
    async with streamablehttp_client(url, headers={"authorization": f"Bearer {token}"}) as (read, write, _), \
            ClientSession(read, write) as session:
        await session.initialize()
        if name == "tools":
            return [t.name for t in (await session.list_tools()).tools], None
        result = await session.call_tool(name, arguments or {})
        text = result.content[0].text if result.content else ""
        return (None, text) if result.isError else (json.loads(text), None)


async def main():
    with tempfile.TemporaryDirectory(prefix="t3-gateway-check-") as tmp:
        config = Path(tmp) / "t3-gateway.toml"
        config.write_text(f'[agents.pm]\nprojects = ["{SITE}"]\nmax_running = 2\n[agents.other]\nprojects = ["{ELSE}"]\n'
                          f'[agents.keyless]\nprojects = ["{SITE}"]\n')
        agents = gateway.load_agents(config, {"T3_GATEWAY_TOKEN_PM": PM, "T3_GATEWAY_TOKEN_OTHER": OTHER})
        check("agents with a token are served, one without is not", sorted(agents) == ["other", "pm"], str(sorted(agents)))
        fake = FakeT3()
        state = Path(tmp) / "state" / "threads.json"
        async with serve(gateway.build(agents, gateway.Threads(state), run=fake)) as url:
            async with httpx.AsyncClient() as http:
                for label, headers in (("no token", {}), ("a wrong token", {"authorization": "Bearer nope"})):
                    r = await http.post(url, json={}, headers=headers)
                    check(f"{label} answers 401", r.status_code == 401, str(r.status_code))
            tools, _ = await call(url, PM, "tools")
            check("the four tools are offered", sorted(tools) == ["list_workers", "message_worker", "read_worker", "start_worker"], str(tools))

            started, error = await call(url, PM, "start_worker", {"project": SITE, "title": "SIT-1 Fixture", "message": BRIEF})
            thread = (started or {}).get("thread")
            args, stdin = fake.calls[-1]
            check("start_worker starts a thread and returns its id", error is None and thread in fake.threads, str(error))
            check("the worker runs in a new worktree from main, the brief on stdin",
                  args[:3] == ("start", SITE, "-") and args[args.index("--worktree") + 1] == "main" and stdin == BRIEF, str(args))
            check("the thread is remembered in the state file, readable only by the owner",
                  json.loads(state.read_text())["pm"][0]["thread"] == thread and oct(state.stat().st_mode)[-3:] == "600")

            _, error = await call(url, PM, "start_worker", {"project": ELSE, "title": "x", "message": BRIEF})
            check("a project that is not the agent's is refused", error is not None and "not yours" in error, str(error))
            _, error = await call(url, PM, "start_worker", {"project": SITE, "title": "x", "message": BRIEF, "branch": "a..b; rm"})
            check("a branch that is no branch name is refused", error is not None and "branch" in error, str(error))
            _, error = await call(url, PM, "start_worker", {"project": SITE, "title": "x", "message": "y" * 20001})
            check("a brief over the limit is refused", error is not None and "over" in error, str(error))

            read, error = await call(url, PM, "read_worker", {"thread": thread})
            check("read_worker gives the state and the latest messages, cut to size",
                  error is None and read["worker"]["status"] == "running" and len(read["messages"][0]["text"]) == gateway.REPLY_MAX
                  and read["messages"][0]["text"].endswith("done"), str(error))
            check("read_worker says nothing about paths or models", "worktreePath" not in read["worker"] and "model" not in read["worker"])
            _, error = await call(url, PM, "message_worker", {"thread": thread, "message": "more"})
            check("message_worker sends to the agent's own worker", error is None and fake.calls[-1] == (("send", thread, "-"), "more"), str(error))

            for tool, arguments in (("read_worker", {"thread": thread}), ("message_worker", {"thread": thread, "message": "hi"})):
                before = len(fake.calls)
                _, error = await call(url, OTHER, tool, arguments)
                check(f"{tool} on another agent's worker is refused and reaches T3 Code not at all",
                      error is not None and "not a worker you started" in error and len(fake.calls) == before, str(error))
            listed, _ = await call(url, OTHER, "list_workers")
            check("another agent sees none of them", listed == {"workers": []}, str(listed))

            await call(url, PM, "start_worker", {"project": SITE, "title": "SIT-2", "message": BRIEF})
            _, error = await call(url, PM, "start_worker", {"project": SITE, "title": "SIT-3", "message": BRIEF})
            check("at the limit of workers at work a third is refused", error is not None and "limit" in error, str(error))
            listed, _ = await call(url, PM, "list_workers")
            check("list_workers lists the agent's workers, newest first",
                  [w["title"] for w in listed["workers"]] == ["SIT-2", "SIT-1 Fixture"], str(listed))

            # Both of pm's workers are at work. A message to a busy one waits its turn; one to a finished worker
            # would wake a third, so it is refused until there is room.
            first, second = thread, listed["workers"][0]["threadId"]
            fake.threads[first]["status"] = "completed"
            fake.threads[second]["status"] = "running"
            await call(url, PM, "start_worker", {"project": SITE, "title": "SIT-4", "message": BRIEF})
            _, error = await call(url, PM, "message_worker", {"thread": first, "message": "wake up"})
            check("a message that would wake a worker past the limit is refused", error is not None and "limit" in error, str(error))
            _, error = await call(url, PM, "message_worker", {"thread": second, "message": "one more thing"})
            check("a message to a worker already at work goes through", error is None, str(error))

            starts = len([c for c in fake.calls if c[0][0] == "start"])
            for t in fake.threads.values():
                t["status"] = "completed"
            answers = await asyncio.gather(*(call(url, PM, "start_worker", {"project": SITE, "title": f"B-{i}", "message": BRIEF}) for i in range(5)))
            check("five starts at once stay within the limit",
                  len([c for c in fake.calls if c[0][0] == "start"]) == starts + 2 and sum(1 for _, e in answers if e) == 3,
                  str([e for _, e in answers]))

            # A project taken from the agent takes its workers along.
            agents["pm"]["projects"] = ["/srv/fixture/new"]
            _, error = await call(url, PM, "read_worker", {"thread": first})
            listed_now, _ = await call(url, PM, "list_workers")
            check("workers of a project the agent no longer has are out of reach",
                  error is not None and "not a worker you started" in error and listed_now == {"workers": []}, str(error))
            agents["pm"]["projects"] = [SITE]

            state.parent.chmod(0o500)
            starts = len([c for c in fake.calls if c[0][0] == "start"])
            for t in fake.threads.values():
                t["status"] = "completed"
            _, error = await call(url, PM, "start_worker", {"project": SITE, "title": "no note", "message": BRIEF})
            state.parent.chmod(0o700)
            check("when the list of workers cannot be written, none is started",
                  error is not None and "started none" in error and len([c for c in fake.calls if c[0][0] == "start"]) == starts, str(error))

            fake.fail = True
            _, error = await call(url, PM, "list_workers")
            check("a failure of T3 Code comes back in its own words", error is not None and "fixture failure" in error, str(error))

        secrets = Path(tmp) / "secrets.env"
        secrets.write_text('OTHER_SECRET=nope\nT3_GATEWAY_TOKEN_PM="quoted-token"\nT3_GATEWAY_TOKEN_OTHER=plain-token\n# T3_GATEWAY_TOKEN_OFF=x')
        check("tokens are read from the secrets file: only the gateway's lines, quotes removed",
              gateway.read_tokens(secrets) == {"T3_GATEWAY_TOKEN_PM": "quoted-token", "T3_GATEWAY_TOKEN_OTHER": "plain-token"},
              str(sorted(gateway.read_tokens(secrets))))
        real, gateway.T3 = gateway.T3, str(Path(tmp) / "no-such-t3")
        try:
            await gateway.t3("list")
            words = ""
        except ValueError as error:
            words = str(error)
        gateway.T3 = real
        check("a T3 Code that cannot be started is a plain error, with no path in it", "could not be started" in words and tmp not in words, words)

        for label, body in (("a name with capitals", '[agents.PM]\nprojects = ["/a"]\n'), ("a relative path", '[agents.pm]\nprojects = ["a"]\n'),
                            ("no projects", "[agents.pm]\n")):
            config.write_text(body)
            try:
                gateway.load_agents(config, {})
                refused = False
            except ValueError:
                refused = True
            check(f"settings with {label} are refused", refused)
        text = "\n".join(r.getMessage() for r in records)
        check("the log holds no token and no brief", PM not in text and BRIEF not in text)
        check("the log names what was done", "started agent=pm" in text and "refused agent=pm" in text, text[-300:])
    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if all(results) else 1)


records: list[logging.LogRecord] = []


class Capture(logging.Handler):
    def emit(self, record):
        records.append(record)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, handlers=[Capture()], force=True)
    asyncio.run(main())
