"""Run the Google Workspace CLI (gws): the one way the relay reaches Google.

Each source has its own small call function (gmail.call_gws, calendar.call_google) that the
checks replace with canned answers; they all end here.
"""

import asyncio
import contextlib
import json
import os
import signal

TIMEOUT_SECONDS = 60.0


class GwsError(Exception):
    """A gws call failed. The text is the HTTP code or a short reason, never the answer's content."""


async def run(path: str, args: list[str], params: dict, body: dict | None = None) -> dict:
    """Run gws with JSON params (and body) and return its JSON answer."""
    cmd = [path, *args, "--params", json.dumps(params)]
    if body is not None:
        cmd += ["--json", json.dumps(body)]
    try:
        # Its own process group, so a kill reaches anything gws started that holds the pipes too.
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, start_new_session=True
        )
    except OSError as e:
        raise GwsError(f"cannot run gws: {type(e).__name__}") from None
    try:
        out, err = await asyncio.wait_for(proc.communicate(), timeout=TIMEOUT_SECONDS)
    except (TimeoutError, asyncio.CancelledError) as e:
        # Never leave gws running: kill its whole group, also when the relay stops mid-call. With
        # every writer gone the pipes end at once, so draining them and reaping gws cannot hang.
        with contextlib.suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGKILL)
        await asyncio.shield(proc.communicate())
        if isinstance(e, asyncio.CancelledError):
            raise
        raise GwsError("timeout") from None
    if proc.returncode != 0:
        raise GwsError(error_code(out) or error_code(err) or f"exit {proc.returncode}")
    try:
        return json.loads(out)
    except ValueError:
        raise GwsError("answer is not JSON") from None


def error_code(text: bytes) -> str | None:
    """The code of a Google error answer ({"error": {"code": 404, ...}}), if the text is one."""
    try:
        error = json.loads(text).get("error")
    except (ValueError, AttributeError):
        return None
    if isinstance(error, dict) and error.get("code"):
        return str(error["code"])
    return None
