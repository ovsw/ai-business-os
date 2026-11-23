"""Mentions by name: an agent's "@<id>" in a Tuff comment becomes a real mention, shown as the name.

Tuff's tools for agents take text only, so an agent mentions someone by writing "@" and that
one's id. Tuff wakes the one named, but shows the bare id to people. Tuff's API takes a real
mention (the kind a person's "@Name" makes), and an agent may edit its own comments. So the relay
rewrites them: same words, the id replaced by a mention with the name. Tuff does not wake anyone
again for an edit, and marks the comment as edited.

When: on each delivery about a task (the comment that caused it is there by then), again when
the woken agent's run ends, for what it wrote meanwhile, and once a minute for every task Tuff's
activity shows a new comment on. That last look is the one that always comes: Tuff sends no
delivery when it holds a wake-up back (its limit on agents handing work to each other) or when
the one mentioned is a person. Only comments on tasks.

Whose comments: those of the agents whose Tuff token the relay holds, as
HOOK_RELAY_TUFF_TOKEN_<NAME> (the agent's name in the URL, in capitals, dashes as underscores).
Tuff lets nobody edit another's comment, so an agent with no token here keeps its bare ids.
With no token at all, nothing is done. Each token is sent to Tuff's address only
([tuff] api, https://usetuff.com unless set).

Left alone: ids of nobody in the workspace, ids inside code, and questions (a comment with
choices), whose edit was not tried.
"""

import asyncio
import logging
import re
import time

import httpx

API = "https://usetuff.com"
TOKEN = "HOOK_RELAY_TUFF_TOKEN_"
UUID = r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
OBJECT_ID = re.compile(UUID)
WRITTEN = re.compile(rf"@({UUID})(?![0-9a-f-])")
PEOPLE_SECONDS = 600.0
ACTIVITY_SECONDS = 60.0
CODE = ("codeBlock", "code_block")

log = logging.getLogger("hook-relay")


def api(settings) -> str:
    value = settings.sources.get("tuff", {}).get("api", API)
    if not isinstance(value, str) or not re.fullmatch(r"https?://[A-Za-z0-9.:\[\]-]+", value):
        raise ValueError("[tuff] api must be Tuff's address, like https://usetuff.com")
    return value


def tokens(settings, agents) -> dict[str, str]:
    """Agent name -> its Tuff token, for the agents that have one."""
    found = {name: settings.secret(TOKEN + name.upper().replace("-", "_")) for name in agents}
    return {name: token for name, token in found.items() if token}


def with_names(node, people: dict[str, str]):
    """The node with every written mention of someone in `people` made a real one, and whether any was."""
    if not isinstance(node, dict) or node.get("type") in CODE:
        return node, False
    content = node.get("content")
    if not isinstance(content, list):
        return node, False
    out, changed = [], False
    for child in content:
        marks = child.get("marks") if isinstance(child, dict) else None
        in_code = isinstance(marks, list) and any(isinstance(m, dict) and m.get("type") == "code" for m in marks)
        if isinstance(child, dict) and child.get("type") == "text" and isinstance(child.get("text"), str) and not in_code:
            text, at = child["text"], 0
            for found in WRITTEN.finditer(text):
                if found.group(1) not in people:
                    continue
                if found.start() > at:
                    out.append(child | {"text": text[at:found.start()]})
                out.append({"type": "mention", "attrs": {"id": found.group(1), "label": people[found.group(1)]}})
                at, changed = found.end(), True
            if at == 0:
                out.append(child)
            elif at < len(text):
                out.append(child | {"text": text[at:]})
        else:
            new, did = with_names(child, people)
            out.append(new)
            changed = changed or did
    return (node | {"content": out}, True) if changed else (node, False)


class Names:
    def __init__(self, relay, agent_tokens: dict[str, str], address: str):
        self.relay = relay
        self.tokens = agent_tokens
        self.api = address
        self.actors: dict[str, str] = {}  # actor id -> its token, for the tokens Tuff took
        self.people: dict[str, str] = {}  # actor id -> name
        self.people_at = 0.0
        self.touched: dict[str, set[str]] = {}  # agent -> tasks to look at again when its run ends
        self.activity_seconds = ACTIVITY_SECONDS
        self.since: dict[str, str] = {}  # token -> the time of the newest activity already looked at

    async def call(self, method: str, path: str, token: str, body: dict | None = None):
        headers = {"authorization": f"Bearer {token}", "accept": "application/json", "user-agent": "hook-relay"}
        answer = await self.relay.forwarder.http.request(method, self.api + path, headers=headers, json=body)
        if not answer.is_success:
            raise httpx.HTTPError(f"status {answer.status_code}")
        return answer.json()

    async def learn(self) -> None:
        """Who each token is, and the names of everyone in the workspace."""
        for agent, token in self.tokens.items():
            if token in self.actors.values():
                continue
            try:  # a token Tuff refuses (expired, replaced) must not stop the other agents' comments
                me = await self.call("GET", "/api/me", token)
                self.actors[str(me["actor"]["id"])] = token
            except (httpx.HTTPError, ValueError, KeyError, TypeError) as error:
                log.warning("token not usable source=tuff agent=%s error=%s", agent, type(error).__name__)
        if not self.actors:
            raise httpx.HTTPError("no usable token")
        if time.monotonic() - self.people_at > PEOPLE_SECONDS or not self.people:
            listed = await self.call("GET", "/api/people", next(iter(self.actors.values())))
            rows = listed if isinstance(listed, list) else next((v for v in listed.values() if isinstance(v, list)), [])
            self.people = {str(p["actor_id"]): p["name"] for p in rows
                           if isinstance(p, dict) and isinstance(p.get("name"), str) and p.get("name") and p.get("actor_id")}
            self.people_at = time.monotonic()

    async def tidy(self, task: str) -> int:
        """Rewrite the agents' comments on one task. Returns how many were changed."""
        if not self.tokens or not OBJECT_ID.fullmatch(task):
            return 0
        done = 0
        async with self.relay.lock("tuff-names"):
            try:
                await self.learn()
                item = await self.call("GET", f"/api/tasks/{task}", next(iter(self.actors.values())))
                for comment in item.get("comments") or []:
                    token = self.actors.get(str(comment.get("author_id")))
                    if not token or comment.get("choices") or comment.get("asked"):
                        continue
                    body, changed = with_names(comment.get("body"), self.people)
                    if changed:
                        await self.call("PATCH", f"/api/comments/{comment['id']}", token, {"body": body})
                        done += 1
            except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as error:
                log.warning("names not fixed source=tuff task=%s error=%s", task, type(error).__name__)
                self.actors.clear()  # a token Tuff took earlier may have ended: the next look asks who each one is again
        if done:
            log.info("names fixed source=tuff task=%s comments=%s", task, done)
        return done

    def touch(self, agent: str, data: dict) -> None:
        """A delivery for `agent`: look at its task now, and again when the agent's run ends."""
        task = data.get("object_id") if data.get("object_type") == "task" else None
        if not self.tokens or not isinstance(task, str) or not OBJECT_ID.fullmatch(task):
            return
        self.touched.setdefault(agent, set()).add(task)
        self.relay.spawn(self.tidy(task))

    def sweep(self, agent: str) -> None:
        """The agent's run ended: look once more at every task it was woken for."""
        for task in sorted(self.touched.pop(agent, set())):
            self.relay.spawn(self.tidy(task))

    async def recent(self) -> set[str]:
        """The tasks with a comment newer than the last look, as each token's activity shows them."""
        tasks: set[str] = set()
        for token in dict.fromkeys(self.tokens.values()):
            try:
                feed = await self.call("GET", "/api/activity", token)
            except (httpx.HTTPError, ValueError):
                continue  # this token next time; tidy() reports a token Tuff refuses
            rows = feed if isinstance(feed, list) else next((v for v in feed.values() if isinstance(v, list)), []) \
                if isinstance(feed, dict) else []
            since, newest = self.since.get(token, ""), self.since.get(token, "")
            for event in rows:
                at = event.get("at") if isinstance(event, dict) else None
                if not isinstance(at, str) or at <= since:
                    continue
                newest = max(newest, at)
                task = event.get("object_id")
                if event.get("action") == "task.comment" and isinstance(task, str) and OBJECT_ID.fullmatch(task):
                    tasks.add(task)
            self.since[token] = newest
        return tasks

    async def follow(self) -> None:
        """Until the relay stops: look at Tuff's activity and rewrite the comments new since the last look."""
        while True:
            try:
                for task in sorted(await self.recent()):
                    await self.tidy(task)
            except Exception as error:  # noqa: BLE001 (one look that breaks must not end the following)
                log.warning("activity not followed source=tuff error=%s", type(error).__name__)
            await asyncio.sleep(self.activity_seconds)
