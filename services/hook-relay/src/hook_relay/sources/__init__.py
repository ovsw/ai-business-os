"""The registered sources. Each later source is one module added to SOURCES.

A source module defines:
  NAME       the source's name, used in the log, the health endpoint and the lost list
  ROUTINE    the Lois routine it forwards to: HOOK_RELAY_<ROUTINE>_ROUTINE_URL and _KEY
  configured(settings) -> bool   its own settings and secrets are present (the routine is checked apart)
  routes(relay) -> list[Route]   its endpoints; they verify the source and call relay.forwarder.submit
and may define:
  tasks(relay) -> list[coroutine]   background work started with the relay and stopped with it (pollers, renewals)
  health(relay) -> dict             extra fields for its entry on the health endpoint
  mergeable(event) -> bool          this event may be merged with others of its project (see forward.py, bursts)
  merged(events) -> dict            the one event that stands for a burst of mergeable events of one project
"""

from . import basecamp, calendar, generic, github, gmail, stripe, telegram, tuff, vercel

SOURCES = [generic, basecamp, github, vercel, stripe, gmail, telegram, calendar, tuff]
