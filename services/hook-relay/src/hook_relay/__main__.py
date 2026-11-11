"""Run the relay: python -I -m hook_relay (run.sh does this with only the named keys)."""

import logging
import os

import uvicorn

from .app import create_app, server_config, setup_logging
from .settings import from_environ
from .sources import SOURCES


def main() -> None:
    setup_logging()
    settings = from_environ()
    log = logging.getLogger("hook-relay")
    log.info("public address %s", settings.public_base_url or "(not set)")
    for s in SOURCES:
        ok = s.configured(settings) and settings.routine(s.ROUTINE) is not None
        log.info("source %s routine=%s %s", s.NAME, s.ROUTINE, "configured" if ok else "not configured")
    port = int(os.environ.get("HOOK_RELAY_PORT", "8767"))
    uvicorn.Server(server_config(create_app(settings), port)).run()


if __name__ == "__main__":
    main()
