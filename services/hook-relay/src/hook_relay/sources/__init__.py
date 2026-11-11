"""The registered sources. Each later source is one module added to SOURCES.

A source module defines:
  NAME       the source's name, used in the log, the health endpoint and the lost list
  ROUTINE    the Lois routine it forwards to: HOOK_RELAY_<ROUTINE>_ROUTINE_URL and _KEY
  configured(settings) -> bool   its own settings and secrets are present (the routine is checked apart)
  routes(relay) -> list[Route]   its endpoints; they verify the source and call relay.forwarder.submit
"""

from . import basecamp, generic, github, stripe, vercel

SOURCES = [generic, basecamp, github, vercel, stripe]
