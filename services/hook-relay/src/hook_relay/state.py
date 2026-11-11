"""State that survives a restart: seen event ids, the lost list, last times per source, and
the sources' own small values (cursors, last ids, watch expiries) as text by key.

One SQLite file, relay.sqlite, in the state folder. Waiting and retrying forwards are not
stored: a restart may lose them, and the Daily catch-up covers that gap.
"""

import sqlite3
import time
from pathlib import Path

SCHEMA = """
CREATE TABLE IF NOT EXISTS seen (event_id TEXT PRIMARY KEY, at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS lost (
    event_id TEXT NOT NULL, source TEXT NOT NULL, kind TEXT, occurred_at TEXT, url TEXT,
    reason TEXT NOT NULL, lost_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS source_times (
    source TEXT PRIMARY KEY, last_received TEXT, last_forwarded TEXT
);
CREATE TABLE IF NOT EXISTS values_by_key (key TEXT PRIMARY KEY, value TEXT NOT NULL);
"""


class State:
    def __init__(self, folder: Path):
        # Only Ovi's account may read the state: it holds event ids and the lost list's URLs.
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        folder.chmod(0o700)
        path = folder / "relay.sqlite"
        path.touch(mode=0o600, exist_ok=True)
        path.chmod(0o600)
        self.db = sqlite3.connect(path, isolation_level=None)
        self.db.executescript(SCHEMA)

    def close(self) -> None:
        self.db.close()

    def seen(self, event_id: str, window: float) -> bool:
        row = self.db.execute("SELECT at FROM seen WHERE event_id = ?", (event_id,)).fetchone()
        return row is not None and row[0] > time.time() - window

    def mark_seen(self, event_id: str, window: float) -> None:
        now = time.time()
        self.db.execute("DELETE FROM seen WHERE at <= ?", (now - window,))
        self.db.execute("INSERT OR REPLACE INTO seen (event_id, at) VALUES (?, ?)", (event_id, now))

    def add_lost(self, source: str, event: dict, reason: str, lost_at: str) -> None:
        self.db.execute(
            "INSERT INTO lost (event_id, source, kind, occurred_at, url, reason, lost_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (event["event_id"], source, event.get("kind"), event.get("occurred_at"), event.get("url"), reason, lost_at),
        )

    def lost(self) -> list[dict]:
        cols = ("event_id", "source", "kind", "occurred_at", "url", "reason", "lost_at")
        rows = self.db.execute(f"SELECT {', '.join(cols)} FROM lost ORDER BY rowid").fetchall()
        return [dict(zip(cols, row)) for row in rows]

    def touch(self, source: str, column: str, at: str) -> None:
        assert column in ("last_received", "last_forwarded")
        self.db.execute(
            f"INSERT INTO source_times (source, {column}) VALUES (?, ?) "
            f"ON CONFLICT(source) DO UPDATE SET {column} = excluded.{column}",
            (source, at),
        )

    def times(self, source: str) -> dict:
        row = self.db.execute(
            "SELECT last_received, last_forwarded FROM source_times WHERE source = ?", (source,)
        ).fetchone()
        return {"last_received": row[0] if row else None, "last_forwarded": row[1] if row else None}

    def get(self, key: str) -> str | None:
        """A source's stored value. Keys start with the source's name: "gmail:history_id"."""
        row = self.db.execute("SELECT value FROM values_by_key WHERE key = ?", (key,)).fetchone()
        return row[0] if row else None

    def put(self, key: str, value: str) -> None:
        self.db.execute(
            "INSERT INTO values_by_key (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, str(value)),
        )

    def items(self, prefix: str) -> dict[str, str]:
        """Every stored value whose key starts with `prefix`, by key."""
        rows = self.db.execute(
            "SELECT key, value FROM values_by_key WHERE substr(key, 1, ?) = ? ORDER BY key", (len(prefix), prefix)
        ).fetchall()
        return dict(rows)

    def delete(self, key: str) -> None:
        self.db.execute("DELETE FROM values_by_key WHERE key = ?", (key,))
