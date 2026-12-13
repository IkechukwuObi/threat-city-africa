"""What changed on each refresh, so the site can show movement instead of a static list.

Compares the events the last refresh published with this refresh's, and keeps a rolling log in
changes.json. Entries are new findings, findings that left the board, and counts that moved.
Counts here are addresses on public blocklists, never victims.
"""

from __future__ import annotations

import json
from pathlib import Path

KEEP = 48  # about twelve hours at one refresh every 15 minutes
MIN_MOVE = 3  # ignore a count that moved by less than this many addresses


def diff(before: list[dict], after: list[dict]) -> list[dict]:
    old = {e["id"]: e for e in before}
    new = {e["id"]: e for e in after}
    out: list[dict] = []
    for i, e in new.items():
        if i not in old:
            out.append({"type": "new", "id": i, "title": e["title"], "severity": e.get("severity")})
    for i, e in old.items():
        if i not in new:
            out.append({"type": "left", "id": i, "title": e["title"], "severity": e.get("severity")})
    for i, e in new.items():
        a, b = (old.get(i) or {}).get("metric"), e.get("metric")
        if (
            i in old
            and isinstance(a, (int, float))
            and isinstance(b, (int, float))
            and abs(b - a) >= MIN_MOVE
        ):
            out.append({"type": "moved", "id": i, "title": e["title"], "from": a, "to": b})
        if i in old and old[i].get("severity") != e.get("severity"):
            out.append(
                {
                    "type": "severity",
                    "id": i,
                    "title": e["title"],
                    "from": old[i].get("severity"),
                    "to": e.get("severity"),
                }
            )
    return out


def update(path: Path, before: list[dict], after: list[dict], at: str) -> dict:
    try:
        log = json.loads(path.read_text())["refreshes"]
    except (OSError, KeyError, TypeError, json.JSONDecodeError):
        log = []
    first = not before
    log.append(
        {"at": at, "baseline": first, "changes": [] if first else diff(before, after), "board": len(after)}
    )
    log = log[-KEEP:]
    doc = {"generated_at": at, "refreshes": log}
    path.write_text(json.dumps(doc, separators=(",", ":")))
    return doc
