"""Tuff source: POST /tuff/<agent>, the wake-up Tuff sends an agent connected as a webhook.

Tuff calls it the moment the agent is given a task or mentioned. The relay then starts that
agent's routine in Botons as a manual run, at once, and answers Tuff with the result.

Why the relay stands in between: a run Botons starts from its own webhook gets no connectors
(the call comes from outside), so an agent woken that way cannot reach Tuff. A manual run,
started through Botons' API with a paired device's token, keeps them.

Unlike the other sources, nothing goes through the forwarder: no queue, no gap, no nine-field
event. Nothing from the delivery is passed on either: the run gets no payload, and the agent
reads its mentions and tasks from Tuff itself. So a replayed or made-up delivery can at most
start one more look at Tuff.

Proof of the caller: the Authorization header Tuff sends, HOOK_RELAY_TUFF_SECRET with or
without "Bearer " in front (the agent's "Authorization header" in Tuff, which Tuff sends as
typed). A wrong key is logged with its shape, never its value. Tuff's own signature (x-signature) is not
checked: it has one secret per agent, and with no payload passed on a replay does no harm.

Our workspace only: [tuff.ids] gives an agent's id in our workspace. A delivery for that agent
whose data.agent_id is another id comes from another workspace (Tuff still sends with the same
key after the move to Magoris): it is logged as dropped, answered 200, and wakes nobody.

Settings: [tuff.agents] maps the name in the URL to the Botons routine's id, one line per
agent. HOOK_RELAY_TUFF_ROUTINE_URL is the address of Botons' API (http://127.0.0.1:7777) and
HOOK_RELAY_TUFF_ROUTINE_KEY a paired device's token.

Names: with an agent's Tuff token in HOOK_RELAY_TUFF_TOKEN_<NAME>, the "@<id>" that agent writes
in a task's comments becomes a mention by name (tuff_names.py), and the relay itself wakes an
agent that another agent gave a task or mentioned when Tuff held that wake-up back (tuff_wake.py).

Bursts: before starting a run the relay asks Botons for the routine's runs. When one is
still queued, the wake-up is skipped: that run has not started, so it will read everything
that arrived. When one is running, one more is queued behind it for what arrived mid-run.
So an agent has at most one run going and one waiting, however many wake-ups arrive. If the
runs cannot be read, the run is started anyway: a spare run costs less than a missed one.

Answers: 202 when Botons took the run or one was already waiting; 401 for a missing or wrong key; 404 for an agent not
listed; 502 when Botons refused or could not be reached, so Tuff tries again.
"""

import asyncio
import hmac
import logging
import re

import httpx
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from . import signed, tuff_claude, tuff_names, tuff_wake

NAME = "tuff"
ROUTINE = "TUFF"
SECRET = "HOOK_RELAY_TUFF_SECRET"

AGENT = re.compile(r"[a-z0-9][a-z0-9-]{0,62}")
ROUTINE_ID = re.compile(r"rt_[a-z0-9]{4,40}")
RUN_POLL_SECONDS = 20.0  # how often a started run is looked at, to know when it ended
RUN_POLLS = 90

log = logging.getLogger("hook-relay")


def agents(settings) -> dict[str, str]:
    """[tuff.agents]: the name in the URL -> the Botons routine's id. Anything else stops the start."""
    table = settings.sources.get(NAME, {}).get("agents", {})
    if not isinstance(table, dict):
        raise ValueError("[tuff.agents] must be a table of agent = \"routine id\"")
    for agent, routine in table.items():
        if not AGENT.fullmatch(agent):
            raise ValueError(f"[tuff.agents] {agent!r}: a name is lower-case letters, digits and dashes")
        if not isinstance(routine, str) or not ROUTINE_ID.fullmatch(routine):
            raise ValueError(f"[tuff.agents] {agent}: the value must be a Botons routine id, like rt_ab12cd34")
    return dict(table)


def agent_ids(settings) -> dict[str, str]:
    """[tuff.ids]: the name in the URL -> that agent's id in our workspace. Anything else stops the start.

    A delivery names the agent it wakes (data.agent_id). For an agent listed here, a delivery naming
    another id comes from another workspace (Tuff, after the move to Magoris) and wakes nobody.
    """
    table = settings.sources.get(NAME, {}).get("ids", {})
    if not isinstance(table, dict):
        raise ValueError("[tuff.ids] must be a table of agent = \"its id\"")
    for agent, value in table.items():
        if not AGENT.fullmatch(agent) or not isinstance(value, str) or not tuff_names.OBJECT_ID.fullmatch(value):
            raise ValueError(f"[tuff.ids] {agent!r}: a lower-case name, and the agent's id (a lower-case uuid) as its value")
    return dict(table)


def configured(settings) -> bool:
    agent_ids(settings)
    listed, claudes = agents(settings), tuff_claude.load(settings)
    both = sorted(set(listed) & set(claudes))
    if both:
        raise ValueError(f"[tuff.agents] and [tuff.claude] both name {', '.join(both)}")
    tuff_names.api(settings)
    tuff_wake.handovers(settings)
    return bool(listed or claudes) and bool(settings.secret(SECRET))


def health(relay) -> dict:
    """Configured: the key Tuff sends, and either Botons agents with Botons' address or agents the relay runs itself."""
    listed, claudes = agents(relay.settings), tuff_claude.load(relay.settings)
    botons = bool(listed) and relay.settings.routine(ROUTINE) is not None
    ready = bool(relay.settings.secret(SECRET)) and (botons or bool(claudes))
    names = sorted(tuff_names.tokens(relay.settings, [*listed, *claudes]))
    return {"configured": ready, "agents": sorted(listed), "claude": sorted(claudes), "names": names}


def tasks(relay) -> list:
    """Background work: following Tuff's activity, when the relay holds an agent's Tuff token."""
    names = getattr(relay, "tuff_names", None)
    return [names.follow()] if names is not None and names.tokens else []


def key_of(header: str) -> tuple[str, str]:
    """The key in an Authorization header and how it came: after "Bearer", or bare."""
    value = header.strip()
    if value[:7].lower() == "bearer ":
        return value[7:].strip(), "with Bearer"
    return value, "without Bearer"


async def statuses(http, url: str, headers: dict) -> list | None:
    """The status of each run of the routine. None when the runs cannot be read."""
    try:
        answer = await http.get(url, headers=headers)
        runs = answer.json() if answer.is_success else None
    except (httpx.HTTPError, ValueError):
        return None
    return [r.get("status") for r in runs if isinstance(r, dict)] if isinstance(runs, list) else None


async def waiting(http, url: str, headers: dict) -> bool:
    """A run of the routine is queued and not yet started. False when the runs cannot be read."""
    return "queued" in (await statuses(http, url, headers) or [])


def routes(relay) -> list[Route]:
    listed = agents(relay.settings)
    ours = agent_ids(relay.settings)
    claudes = {name: tuff_claude.Claude(relay, name, s) for name, s in tuff_claude.load(relay.settings).items()}
    relay.tuff_claudes = claudes  # for the checks
    names = tuff_names.Names(relay, tuff_names.tokens(relay.settings, [*listed, *claudes]), tuff_names.api(relay.settings))
    relay.tuff_names = names  # for the checks
    relay.tuff_run_poll_seconds = RUN_POLL_SECONDS
    for name, claude in claudes.items():
        claude.after_answer = lambda name=name: names.sweep(name)
    watching: set[str] = set()

    async def after_runs(agent: str, url: str, headers: dict) -> None:
        """When the agent's runs in Botons have ended, look again at the tasks it was woken for.

        Runs that cannot be read count as still at work. After the last look the tasks are swept anyway:
        that rewrites what is there by then, and any later delivery about a task looks at it again.
        """
        try:
            for _ in range(RUN_POLLS):
                await asyncio.sleep(relay.tuff_run_poll_seconds)
                found = await statuses(relay.forwarder.http, url, headers)
                if found is not None and "queued" not in found and "running" not in found:
                    break
        finally:
            watching.discard(agent)  # before the sweep: a wake-up from here on gets a watcher of its own
        names.sweep(agent)

    def watch(agent: str, url: str, headers: dict) -> None:
        if names.tokens and agent not in watching:
            watching.add(agent)
            relay.spawn(after_runs(agent, url, headers))

    async def wake(agent: str, body: dict, delivery_id: str) -> JSONResponse:
        """Wake one agent: for a delivery from Tuff, and for a wake-up the relay makes itself."""
        botons = relay.settings.routine(ROUTINE)
        if agent in claudes:
            relay.state.touch(NAME, "last_received", signed.now())
            answer = await claudes[agent].handle(delivery_id, body)
            if answer.status_code == 202:
                relay.state.touch(NAME, "last_forwarded", signed.now())
            return answer
        routine = listed.get(agent)
        if routine is None or not botons:
            relay.forwarder.drop(NAME, "agent not listed")
            return JSONResponse({"error": "unknown agent"}, status_code=404)
        relay.state.touch(NAME, "last_received", signed.now())
        url, token = botons
        runs = f"{url.rstrip('/')}/api/routines/{routine}"
        headers = {"authorization": f"Bearer {token}", "content-type": "application/json"}
        async with relay.lock(f"tuff-{agent}"):  # two wake-ups at once must not both find nothing waiting
            if await waiting(relay.forwarder.http, f"{runs}/runs", headers):
                log.info("skipped source=%s agent=%s reason=a run is already waiting", NAME, agent)
                watch(agent, f"{runs}/runs", headers)  # that run may have been queued before this relay started
                return JSONResponse({"status": "waiting"}, status_code=202)
            try:
                answer = await relay.forwarder.http.post(f"{runs}/run", content=b"{}", headers=headers)
            except httpx.HTTPError as error:
                log.warning("wake failed source=%s agent=%s error=%s", NAME, agent, type(error).__name__)
                return JSONResponse({"status": "failed"}, status_code=502)
        if not answer.is_success:
            log.warning("wake failed source=%s agent=%s status=%s", NAME, agent, answer.status_code)
            return JSONResponse({"status": "failed"}, status_code=502)
        relay.state.touch(NAME, "last_forwarded", signed.now())
        log.info("woke source=%s agent=%s", NAME, agent)
        watch(agent, f"{runs}/runs", headers)
        return JSONResponse({"status": "started"}, status_code=202)

    wakes = tuff_wake.Wakes(relay, names, wake, tuff_wake.handovers(relay.settings))
    relay.tuff_wakes = wakes  # for the checks
    names.on_events = wakes.look

    async def receive(request: Request):
        secret = relay.settings.secret(SECRET)
        botons = relay.settings.routine(ROUTINE)
        agent = request.path_params["agent"]
        if not secret or (not botons and agent not in claudes):
            return signed.unauthorized(relay, NAME, "not configured")
        given = request.headers.get("authorization")
        if not given:
            return signed.unauthorized(relay, NAME, "missing key")
        key, shape = key_of(given)
        if not hmac.compare_digest(key.encode(), secret.encode()):
            same = "same" if len(key) == len(secret) else "other"
            return signed.unauthorized(relay, NAME, f"wrong key ({shape}, {same} length)")
        body = signed.json_object(await request.body()) or {}
        data = body.get("data") if isinstance(body.get("data"), dict) else {}
        data.pop("relay", None)  # only the relay itself says a wake-up is its own
        if agent in ours and data.get("agent_id") != ours[agent]:
            # Same key, other workspace: the agent's id there is not its id here. 200, so it is not sent again.
            relay.forwarder.drop(NAME, f"other workspace agent={agent}")
            return JSONResponse({"status": "dropped", "reason": "other workspace"}, status_code=200)
        if agent in claudes or agent in listed:
            names.touch(agent, data)
            wakes.note(agent, body.get("event"), data)
        return await wake(agent, body, request.headers.get("x-delivery-id", "").strip()[:80])

    return [Route("/tuff/{agent}", receive, methods=["POST"])]
