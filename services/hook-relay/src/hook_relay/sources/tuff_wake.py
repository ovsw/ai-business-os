"""Wake-ups the relay makes itself, for the ones Tuff holds back.

Tuff stops waking agents after a few hand-overs between agents in a row (one gives the other a
task or mentions it) until a person does something. A project manager agent handing work to a
worker, the worker reporting back and the manager sending it back is already one too many. Tuff
still records all of it in its activity, which the relay reads once a minute (tuff_names.py).

So for each new activity on a task done by an agent the relay knows (one whose Tuff token it
holds), it works out which other such agents were given the task or mentioned in the comment.
For each it waits a few seconds; if Tuff's own delivery for that agent and task did not come, it
wakes the agent the way a delivery would. A wake-up too many costs one look at Tuff, so in doubt
it wakes.

What the agent gets: nothing people wrote. A Botons agent's routine is started with no payload,
as always. An agent the relay runs gets the task's handle with fixed words. Tuff makes no
notification for a wake-up it held back, so `my_mentions` is empty: the agent must look at the
task itself, which the fixed words say and the project's document for agents must say too.

The relay's own limit: [tuff] handovers (20 unless set) hand-overs between agents on one task
with no person's activity on it in between. One more is not woken; the relay says so once in a
comment on the task. Any activity by a person on the task starts the count again.

Tries: an activity whose task cannot be read is looked at again at the next looks, and a wake-up
the agent's side refuses is made again, each a few times before it is given up and logged.

Not covered: activity older than the relay's start, and anything outside tasks.
"""

import asyncio
import logging
import time
from collections import deque
from datetime import datetime

from . import tuff_names

HANDOVERS = 20
GRACE_SECONDS = 8.0  # how long Tuff's own delivery is waited for
SLACK_SECONDS = 10.0  # a delivery this long before the activity's time still counts as its delivery
SEEN_MAX = 2000
TRIES = 5  # looks at one activity whose task cannot be read
WAKE_TRIES = 3
WAKE_RETRY_SECONDS = 30.0

STOPPED = ("The relay stopped waking agents on this task: {count} hand-overs between agents in a row with no person "
           "in between. Any comment from a person lets them carry on.")

log = logging.getLogger("hook-relay")


def handovers(settings) -> int:
    value = settings.sources.get("tuff", {}).get("handovers", HANDOVERS)
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        raise ValueError("[tuff] handovers must be a whole number, 1 or more")
    return value


def epoch(at: str) -> float | None:
    try:
        return datetime.fromisoformat(at.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def mentioned(node, found: set[str]) -> set[str]:
    """The ids mentioned in a comment's body: real mentions and written ones ("@<id>")."""
    if isinstance(node, dict):
        if node.get("type") == "mention" and isinstance(node.get("attrs"), dict):
            found.add(str(node["attrs"].get("id")))
        if node.get("type") == "text" and isinstance(node.get("text"), str):
            found.update(tuff_names.WRITTEN.findall(node["text"]))
        for child in node.get("content") or []:
            mentioned(child, found)
    return found


class Wakes:
    def __init__(self, relay, names, wake, limit: int):
        self.relay = relay
        self.names = names
        self.wake = wake  # async (agent, body, delivery id) -> response, the same a delivery from Tuff goes through
        self.limit = limit
        self.grace = GRACE_SECONDS
        self.retry_seconds = WAKE_RETRY_SECONDS
        # (agent, task id, kind of wake-up) -> when Tuff's deliveries came; each stands for one activity of that
        # kind, and is taken off when matched
        self.delivered: dict[tuple[str, str, str], list[float]] = {}
        self.used: deque[str] = deque(maxlen=SEEN_MAX)  # comments already taken as the source of an activity
        self.undone: list[tuple[dict, int]] = []  # activity whose task could not be read, with the looks it had
        self.seen: deque[str] = deque(maxlen=SEEN_MAX)  # activity ids already looked at
        self.hops: dict[str, int] = {}  # task id -> hand-overs between agents since a person's last activity
        self.stopped: set[str] = set()  # tasks the relay said it stopped on

    def note(self, agent: str, kind, data: dict) -> None:
        """A delivery from Tuff came for this agent: `kind` is its event, agent.assigned or agent.mentioned."""
        task = data.get("object_id")
        if data.get("object_type") == "task" and isinstance(task, str) and isinstance(kind, str):
            came = self.delivered.setdefault((agent, task, kind), [])
            came.append(time.time())
            del came[:-50]

    def agents(self) -> dict[str, str]:
        """Actor id -> agent name, for the agents whose token Tuff took."""
        name_of = {token: name for name, token in self.names.tokens.items()}
        return {actor: name_of[token] for actor, token in self.names.actors.items() if token in name_of}

    async def targets(self, event: dict, agents: dict[str, str]) -> tuple[str, list[str]]:
        """What the activity is to the agents it names: the kind of wake-up and their actor ids."""
        actor, task = event["actor_id"], event["object_id"]
        ids: set[str] = set()
        kind = "agent.mentioned"
        if event.get("action") in ("task.update", "task.create"):  # given to someone later, or made already given
            given = event.get("meta", {}).get("given_ids") if isinstance(event.get("meta"), dict) else None
            ids, kind = {str(i) for i in given} if isinstance(given, list) else set(), "agent.assigned"
        elif event.get("action") == "task.comment":
            at = epoch(event["at"])
            item = await self.names.task(task) or {}
            # The activity does not name its comment: it is the author's comment nearest in time that no other
            # activity was matched to. So two comments seconds apart are not both read for each activity.
            near = [(abs(made - at), comment) for comment in item.get("comments") or []
                    if str(comment.get("author_id")) == actor and comment.get("id") not in self.used and at is not None
                    and (made := epoch(str(comment.get("created_at")))) is not None and abs(made - at) <= 3]
            if near:
                comment = min(near, key=lambda pair: pair[0])[1]
                self.used.append(comment.get("id"))
                mentioned(comment.get("body"), ids)
        return kind, sorted(i for i in ids if i in agents and i != actor)

    async def look(self, events: list[dict]) -> None:
        """New activity, oldest first: count the hand-overs between agents and wake who Tuff did not."""
        agents = self.agents()
        tried = {id(e): tries for e, tries in self.undone}
        todo, self.undone = [e for e, _ in self.undone] + list(events), []
        for event in sorted(todo, key=lambda e: e["at"]):
            task, actor, number = event.get("object_id"), event.get("actor_id"), event.get("object_number")
            first = id(event) not in tried
            if (first and event.get("id") in self.seen) or event.get("object_type") != "task" or not isinstance(task, str) \
                    or not tuff_names.OBJECT_ID.fullmatch(task) or not isinstance(actor, str):
                continue
            if first:
                self.seen.append(event.get("id"))
            if actor not in agents:  # a person did something on the task: the agents may carry on
                self.hops.pop(task, None)
                self.stopped.discard(task)
                continue
            try:
                kind, ids = await self.targets(event, agents)
            except Exception as error:  # noqa: BLE001 (one activity that cannot be read must not stop the others)
                tries = tried.get(id(event), 0) + 1
                if tries < TRIES:
                    self.undone.append((event, tries))  # looked at again at the next look
                else:
                    log.warning("activity given up source=tuff task=%s error=%s", task, type(error).__name__)
                continue
            handle = f"{event.get('project_key')}-{number}" if isinstance(number, int) else None
            for actor_id in ids:
                self.hops[task] = self.hops.get(task, 0) + 1
                if self.hops[task] > self.limit:
                    await self.stop(task)
                    continue
                body = {"event": kind, "data": {"object_type": "task", "object_id": task, "relay": True}
                        | ({"handle": handle} if handle else {})}
                self.relay.spawn(self.late(agents[actor_id], task, kind, event, body))

    async def late(self, agent: str, task: str, kind: str, event: dict, body: dict) -> None:
        await asyncio.sleep(self.grace)
        at = epoch(event["at"]) or 0.0
        came = self.delivered.get((agent, task, kind), [])
        match = next((t for t in came if t >= at - SLACK_SECONDS), None)
        if match is not None:
            came.remove(match)  # Tuff woke it itself; that delivery stands for this activity only
            return
        log.info("wake-up made source=tuff agent=%s task=%s reason=none came from Tuff", agent, task)
        for attempt in range(WAKE_TRIES):
            answer = await self.wake(agent, body, f"relay-{event.get('id')}")
            if answer.status_code < 500:
                return
            if attempt + 1 < WAKE_TRIES:
                await asyncio.sleep(self.retry_seconds)
        log.warning("wake-up given up source=tuff agent=%s task=%s tries=%s", agent, task, WAKE_TRIES)

    async def stop(self, task: str) -> None:
        if task in self.stopped:
            return
        self.stopped.add(task)
        log.warning("hand-overs stopped source=tuff task=%s limit=%s", task, self.limit)
        text = STOPPED.format(count=self.limit)
        body = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}]}
        try:
            await self.names.call("POST", f"/api/tasks/{task}/comments", next(iter(self.names.actors.values())), {"body": body})
        except Exception as error:  # noqa: BLE001 (the stop holds without the comment)
            log.warning("stop not said source=tuff task=%s error=%s", task, type(error).__name__)
