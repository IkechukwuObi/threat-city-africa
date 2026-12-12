"""The public accuracy scoreboard: once a day, score the Lookout's South Africa tag against a
labelled set of real headlines.

The labelled set (evals/sa_labels.jsonl) holds confirmed South African cyber incidents reported by
South African outlets, and international stories that are not about South Africa, each with its
link. A story counts as tagged South African when the Lookout rates it certain or high. Labels were
first set by Claude from each story's own headline and outlet, and are open for review; the
scoreboard says so on the site.
"""

from __future__ import annotations

import hashlib
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

from .feeds.news import sa_confidence

KEEP_DAYS = 30


def score(rows: list[dict]) -> dict:
    tp = fp = fn = tn = 0
    misses, false_alarms = [], []
    for r in rows:
        said = sa_confidence(r["origin"], f"{r['title']} {r.get('summary', '')}") in ("certain", "high")
        if said and r["sa"]:
            tp += 1
        elif said:
            fp += 1
            false_alarms.append(r["title"])
        elif r["sa"]:
            fn += 1
            misses.append(r["title"])
        else:
            tn += 1
    precision = tp / (tp + fp) if tp + fp else None
    recall = tp / (tp + fn) if tp + fn else None
    f1 = 2 * precision * recall / (precision + recall) if precision and recall else None
    return {
        "n": len(rows),
        "positives": tp + fn,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "precision": round(precision, 3) if precision is not None else None,
        "recall": round(recall, 3) if recall is not None else None,
        "f1": round(f1, 3) if f1 is not None else None,
        "misses": misses[:8],
        "false_alarms": false_alarms[:8],
    }


def run(data_dir: Path, labels: Path, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    raw = labels.read_text()
    rows = [json.loads(line) for line in raw.splitlines() if line.strip()]
    digest = hashlib.sha256(raw.encode()).hexdigest()[:12]
    path = data_dir / "scoreboard.json"
    prev = json.loads(path.read_text()) if path.exists() else {}
    day = now.date().isoformat()
    # Nightly: score once per day, and again only when the labels change.
    if prev.get("date") == day and prev.get("labels") == digest:
        print("scoreboard: already scored today")
        return prev
    result = score(rows)
    history = [h for h in prev.get("history", []) if h["date"] != day]
    history.append({"date": day, **{k: result[k] for k in ("precision", "recall", "f1", "n")}})
    out = {
        "date": day,
        "scored_at": now.isoformat(timespec="seconds"),
        "labels": digest,
        "task": "Is this story about South Africa?",
        "method": "The Lookout's South Africa tag (certain or high) against labelled real headlines.",
        "labelled_by": "First labels set by Claude from each story's headline and outlet; open for review.",
        **result,
        "history": history[-KEEP_DAYS:],
    }
    path.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(f"scoreboard: precision {out['precision']}, recall {out['recall']} on {out['n']} stories")
    return out


if __name__ == "__main__":
    run(Path(sys.argv[1]), Path(sys.argv[2]))
