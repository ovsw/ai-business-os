"""The Starlette app: the sources' routes plus GET /health, and the forwarder's lifetime."""

import asyncio
import contextlib
import hmac
import logging

import uvicorn
from starlette.applications import Starlette
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from .forward import Forwarder
from .settings import Settings
from .sources import SOURCES
from .state import State


class Relay:
    """What a source's routes and tasks get: the settings, the state and the forwarder."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.state = State(settings.state_dir)
        self.forwarder = Forwarder(
            settings,
            self.state,
            {s.NAME: s.ROUTINE for s in SOURCES},
            {s.NAME: s for s in SOURCES if hasattr(s, "merged")},
        )
        self.tasks: set[asyncio.Task] = set()
        self.locks: dict[str, asyncio.Lock] = {}

    def spawn(self, coro) -> asyncio.Task:
        """Run work in the background (a poller, a push handled after its answer); stopped with the relay."""
        task = asyncio.create_task(coro)
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return task

    def lock(self, name: str) -> asyncio.Lock:
        """One lock per name, so a source can keep one piece of work from running twice at once."""
        return self.locks.setdefault(name, asyncio.Lock())

    async def stop_tasks(self) -> None:
        for task in list(self.tasks):
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)

    def health(self) -> dict:
        sources = {}
        for s in SOURCES:
            configured = s.configured(self.settings) and self.settings.routine(s.ROUTINE) is not None
            extra = s.health(self) if hasattr(s, "health") else {}
            sources[s.NAME] = {"routine": s.ROUTINE, "configured": configured, **self.state.times(s.NAME), **extra}
        return {"sources": sources, "waiting": self.forwarder.waiting, "lost": self.state.lost()}


def create_app(settings: Settings) -> Starlette:
    for source in SOURCES:  # a setting of the wrong kind raises ValueError here, before anything starts
        source.configured(settings)
    relay = Relay(settings)

    async def health(request: Request):
        token = settings.secret("HOOK_RELAY_HEALTH_TOKEN")
        given = request.headers.get("authorization", "")
        if not token or not hmac.compare_digest(given.encode(), f"Bearer {token}".encode()):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        return JSONResponse(relay.health())

    @contextlib.asynccontextmanager
    async def lifespan(_app):
        await relay.forwarder.start()
        for source in SOURCES:
            for task in source.tasks(relay) if hasattr(source, "tasks") else []:
                relay.spawn(task)
        try:
            yield
        finally:
            await relay.stop_tasks()
            await relay.forwarder.stop()
            relay.state.close()

    routes = [Route("/health", health, methods=["GET"])]
    for source in SOURCES:
        routes += source.routes(relay)
    app = Starlette(routes=routes, lifespan=lifespan)
    app.state.relay = relay
    return app


def setup_logging(*handlers) -> None:
    """One line per step on stderr (journald). httpx stays quiet: its lines carry routine URLs."""
    logging.basicConfig(
        level=logging.INFO, format="%(levelname)s %(name)s %(message)s", handlers=list(handlers) or None, force=True
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)


def server_config(app, port: int) -> uvicorn.Config:
    # No access log: request paths carry the secret path segments.
    return uvicorn.Config(app, host="127.0.0.1", port=port, access_log=False, log_config=None)
