"""Settings: secrets from the environment, everything else from the TOML file.

Secrets (all named HOOK_RELAY_*) come from the environment, which run.sh fills from
~/.config/ovs/secrets.env. Settings that name clients, and the timings, come from
~/.config/ovs/hook-relay.toml (HOOK_RELAY_CONFIG overrides the path). A missing file
means all defaults.
"""

import math
import os
import tomllib
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

DEFAULT_CONFIG = "~/.config/ovs/hook-relay.toml"


@dataclass(frozen=True)
class Settings:
    env: Mapping[str, str]
    # Public address of the relay (Tailscale Funnel path, prefix stripped before the app sees it).
    # Only for the parts that must print or register a URL; the app itself serves from "/".
    public_base_url: str = ""
    state_dir: Path = Path("~/.local/state/hook-relay").expanduser()
    forward_gap_seconds: float = 120.0
    retry_first_delay_seconds: float = 60.0
    retry_max_delay_seconds: float = 900.0
    retry_window_seconds: float = 3600.0
    dedupe_window_seconds: float = 86400.0
    # A source that merges bursts sends one event for this many (or more) waiting events of one project.
    burst_min: int = 3
    # Per-source tables of the TOML file ([basecamp], [github], ...), for the source modules.
    sources: Mapping[str, Mapping] = field(default_factory=dict)

    @classmethod
    def load(cls, env: Mapping[str, str]) -> "Settings":
        path = Path(env.get("HOOK_RELAY_CONFIG") or DEFAULT_CONFIG).expanduser()
        data = tomllib.loads(path.read_text()) if path.is_file() else {}
        relay = data.get("relay", {})
        sources = {k: v for k, v in data.items() if k != "relay" and isinstance(v, dict)}
        kwargs = {}
        for name in (
            "forward_gap_seconds",
            "retry_first_delay_seconds",
            "retry_max_delay_seconds",
            "retry_window_seconds",
            "dedupe_window_seconds",
        ):
            if name in relay:
                kwargs[name] = float(relay[name])
        if "burst_min" in relay:
            burst_min = relay["burst_min"]
            if isinstance(burst_min, bool) or not isinstance(burst_min, int) or burst_min < 2:
                raise ValueError(f"{path}: [relay] burst_min must be a whole number, 2 or more")
            kwargs["burst_min"] = burst_min
        if "public_base_url" in relay:
            kwargs["public_base_url"] = str(relay["public_base_url"]).rstrip("/")
        if "state_dir" in relay:
            kwargs["state_dir"] = Path(relay["state_dir"]).expanduser()
        for name, value in kwargs.items():
            if name.endswith("_seconds"):
                too_low = value < 0 if name == "forward_gap_seconds" else value <= 0
                if not math.isfinite(value) or too_low:
                    raise ValueError(f"{path}: [relay] {name} must be a finite number above 0 (the gap may be 0)")
        return cls(env=dict(env), sources=sources, **kwargs)

    def secret(self, name: str) -> str:
        return (self.env.get(name) or "").strip()

    def routine(self, routine: str) -> tuple[str, str] | None:
        """URL and key of a Lois routine, or None when either is missing."""
        url = self.secret(f"HOOK_RELAY_{routine}_ROUTINE_URL")
        key = self.secret(f"HOOK_RELAY_{routine}_ROUTINE_KEY")
        return (url, key) if url and key else None

    def public_url(self, path: str) -> str:
        return f"{self.public_base_url}/{path.lstrip('/')}"


def seconds(settings: Settings, table: str, key: str, default: float, maximum: float = math.inf) -> float:
    """A source's interval setting ([table] key), checked: a finite number above 0, at most `maximum`.

    A bad value raises ValueError, which stops the start (the source's configured() calls this).
    """
    value = settings.sources.get(table, {}).get(key, default)
    try:
        number = float(value)
    except (TypeError, ValueError):
        number = math.nan
    if isinstance(value, bool) or not math.isfinite(number) or number <= 0 or number > maximum:
        raise ValueError(f"[{table}] {key} must be a finite number above 0 and at most {maximum:g}, got {value!r}")
    return number


def from_environ() -> Settings:
    return Settings.load(os.environ)
