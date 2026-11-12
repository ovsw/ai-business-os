"""Forwarding: the one path every source's events take to Lois.

submit() is called by a source with an event in the outbound shape (the nine FIELDS). It
drops events whose routine is not configured and event ids seen in the last day, then puts
the event on one queue. One worker sends from that queue, in the order received, with a gap
after every send, so two runs of Lois never edit the same gauge note at once. A failed send
is retried with growing delay, through the same queue, until the retry window ends; then the
event goes on the lost list.

Bursts: a source may define mergeable(event) and merged(events). When the worker is about to
send an event of such a source and at least burst_min mergeable events of the same project
wait (that one included), it sends the one event merged() makes of them instead: one run of
Lois, not one per event. A bulk change (a backfill of 84 to-dos, Ovi, 2026-11-11) would
otherwise trickle to her for hours. Events that are retried are never merged.

The log gets one line per step and never a payload, a title, a summary or a key.
"""

import asyncio
import logging
import time
from collections import deque
from dataclasses import dataclass
from datetime import UTC, datetime

import httpx

from .settings import Settings
from .state import State

FIELDS = ("source", "kind", "occurred_at", "project_hint", "title", "summary", "url", "actor", "event_id")

log = logging.getLogger("hook-relay")


def now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


@dataclass
class Job:
    source: str
    routine: str
    event: dict
    first_try: float | None = None  # set at the first send: time waiting in the queue does not count
    tries: int = 0
    merged: tuple[str, ...] = ()  # event ids of the events this job stands for, when it is a burst


class Forwarder:
    def __init__(self, settings: Settings, state: State, routines: dict[str, str], mergers: dict | None = None):
        self.settings = settings
        self.state = state
        self.routines = routines  # source name -> routine name
        self.mergers = mergers or {}  # source name -> its module, for the sources that merge bursts
        self.jobs: deque[Job] = deque()
        self.wake = asyncio.Event()
        self.pending: set[str] = set()  # event ids accepted and not yet forwarded or lost
        self.tasks: set[asyncio.Task] = set()
        self.http: httpx.AsyncClient | None = None
        self.worker: asyncio.Task | None = None

    async def start(self) -> None:
        self.http = httpx.AsyncClient(timeout=30)
        self.worker = asyncio.create_task(self._work())

    async def stop(self) -> None:
        for task in [self.worker, *self.tasks]:
            if task:
                task.cancel()
        await asyncio.gather(*(t for t in [self.worker, *self.tasks] if t), return_exceptions=True)
        if self.http:
            await self.http.aclose()

    @property
    def waiting(self) -> int:
        return len(self.pending)

    def submit(self, source: str, event: dict) -> tuple[bool, str]:
        """Accept an event for forwarding. Returns (queued, reason when dropped).

        Synchronous on purpose: the order of calls is the order of the queue.
        """
        event = {k: event.get(k) for k in FIELDS}
        event_id = event["event_id"]
        log.info("received source=%s kind=%s event_id=%s", source, event["kind"], event_id)
        self.state.touch(source, "last_received", now_iso())
        routine = self.routines[source]
        if self.settings.routine(routine) is None:
            return self.drop(source, "not configured", event_id)
        if event_id in self.pending or self.state.seen(event_id, self.settings.dedupe_window_seconds):
            return self.drop(source, "duplicate", event_id)
        self.pending.add(event_id)
        self._put(Job(source, routine, event))
        return True, ""

    def drop(self, source: str, reason: str, event_id: str | None = None) -> tuple[bool, str]:
        log.info("dropped source=%s event_id=%s reason=%s", source, event_id or "-", reason)
        return False, reason

    def _put(self, job: Job) -> None:
        self.jobs.append(job)
        self.wake.set()

    def _next(self) -> Job:
        """The next job to send: the head of the queue, or the burst it belongs to."""
        job = self.jobs.popleft()
        merger = self.mergers.get(job.source)
        project = job.event["project_hint"]

        def joins(j: Job) -> bool:
            return (
                j.source == job.source
                and not j.tries
                and not j.merged
                and j.event["project_hint"] == project
                and merger.mergeable(j.event)
            )

        if merger is None or project is None or not joins(job):
            return job
        others = [j for j in self.jobs if joins(j)]
        if 1 + len(others) < self.settings.burst_min:
            return job
        events = [job.event, *(j.event for j in others)]
        try:
            made = merger.merged(events)
            burst = Job(
                job.source, job.routine, {k: made.get(k) for k in FIELDS}, merged=tuple(e["event_id"] for e in events)
            )
        except Exception:  # a source's merge must never stop the worker: the events leave one by one instead
            log.exception("merge failed source=%s events=%d event_id=%s", job.source, len(events), job.event["event_id"])
            return job
        for j in others:
            self.jobs.remove(j)
        # The burst's own id is not added to pending: `waiting` counts the events it stands for.
        log.info("merged source=%s events=%d event_id=%s", job.source, len(events), burst.event["event_id"])
        return burst

    async def _work(self) -> None:
        next_send = 0.0
        while True:
            while not self.jobs:
                self.wake.clear()
                await self.wake.wait()
            # The job is taken after the wait, so everything that arrived meanwhile can join its burst.
            await asyncio.sleep(max(0.0, next_send - time.monotonic()))
            job = self._next()
            try:
                await self._send(job)
            except Exception as e:  # never let one event stop the worker; the catch-up sees it on the lost list
                log.exception("lost source=%s event_id=%s reason=error", job.source, job.event["event_id"])
                try:
                    self.state.add_lost(job.source, job.event, f"error {type(e).__name__}", now_iso())
                except Exception:  # storage down too: the log line above is the only record
                    log.exception("lost-list write failed source=%s event_id=%s", job.source, job.event["event_id"])
                self._finish(job)
            next_send = time.monotonic() + self.settings.forward_gap_seconds

    async def _send(self, job: Job) -> None:
        job.tries += 1
        if job.first_try is None:
            job.first_try = time.monotonic()
        event_id = job.event["event_id"]
        target = self.settings.routine(job.routine)
        if target is None:  # the routine was configured at submit; keep the rule simple
            self.drop(job.source, "not configured", event_id)
            self._finish(job)
            return
        url, key = target
        try:
            r = await self.http.post(url, json=job.event, headers={"Authorization": f"Bearer {key}"})
            failure = None if r.is_success else f"status {r.status_code}"
        except httpx.HTTPError as e:
            r, failure = None, type(e).__name__
        if failure is None:
            try:
                run = r.json().get("runUuid") or "-"
            except (ValueError, AttributeError):
                run = "-"
            log.info("forwarded source=%s event_id=%s runUuid=%s", job.source, event_id, run)
            for seen in (event_id, *job.merged):
                self.state.mark_seen(seen, self.settings.dedupe_window_seconds)
            self.state.touch(job.source, "last_forwarded", now_iso())
            self._finish(job)
            return
        s = self.settings
        delay = min(s.retry_first_delay_seconds * 2 ** (job.tries - 1), s.retry_max_delay_seconds)
        if time.monotonic() - job.first_try + delay > s.retry_window_seconds:
            log.warning("lost source=%s event_id=%s tries=%d reason=%s", job.source, event_id, job.tries, failure)
            self.state.add_lost(job.source, job.event, failure, now_iso())
            # Not marked seen: a later copy of the same event gets a fresh try.
            self._finish(job)
            return
        log.warning(
            "retry source=%s event_id=%s try=%d in=%gs reason=%s", job.source, event_id, job.tries, delay, failure
        )
        task = asyncio.create_task(self._requeue(job, delay))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def _requeue(self, job: Job, delay: float) -> None:
        await asyncio.sleep(delay)
        self._put(job)

    def _finish(self, job: Job) -> None:
        self.pending.difference_update((job.event["event_id"], *job.merged))  # a burst's own id was never added
