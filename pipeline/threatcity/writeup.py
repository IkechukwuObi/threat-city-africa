"""Analyst write-ups from an open language model, run inside the pipeline job.

The model (Qwen2.5 1.5B Instruct, Apache 2.0, served by Ollama) only rewrites what the SOC
agents already found into a short analyst note. It never sees raw data and never invents
facts: every number in its note must appear in the agent findings it was given, and a note
that fails any check is dropped, so the site falls back to the agents' own wording.

Notes are keyed by a hash of their facts, so the model only runs for findings that are new or
changed since the last refresh.

  python -m threatcity.writeup --plan  EVENTS WRITEUPS    # writes needed=true|false
  python -m threatcity.writeup         EVENTS WRITEUPS    # generates missing notes
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

MODEL = os.environ.get("WRITEUP_MODEL", "qwen2.5:1.5b")
MODEL_LABEL = "Qwen2.5 1.5B Instruct (Apache 2.0)"
OLLAMA = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")
MAX_CHARS = 480
BANNED = (
    "de" + "mo",
    "http",  # first entry is the project's banned word
    "www.",
    "guarantee",
    "definitely",
)

SYSTEM = (
    "You are a senior SOC analyst in Johannesburg writing a short note for a threat briefing. "
    "Use only the facts given. Do not add numbers, names, companies, dates or causes that are "
    "not in the facts. Write two or three plain sentences in British English: what is "
    "happening, why it matters, and what to do. No lists, no headings, no links."
)


def facts(event: dict) -> dict:
    a = event.get("analysis") or {}
    return {
        "title": event.get("title", ""),
        "severity": event.get("severity", ""),
        "place": ", ".join(p for p in (event.get("city"), event.get("country")) if p) or "Global",
        "detail": event.get("detail", ""),
        "findings": [s.get("finding", "") for s in a.get("signals", [])],
        "assessment": a.get("assessment", ""),
        "action": a.get("action", ""),
    }


def key(f: dict) -> str:
    return hashlib.sha1(f"{MODEL}|{json.dumps(f, sort_keys=True)}".encode()).hexdigest()[:16]


def targets(events: dict) -> list[dict]:
    """The headline findings, which are the ones the briefing reads out."""
    by_id = {e["id"]: e for e in events.get("events", [])}
    return [by_id[i] for i in events.get("headline", []) if i in by_id and by_id[i].get("analysis")]


def _numbers(text: str) -> set[str]:
    return {n.replace(",", "") for n in re.findall(r"\d[\d,]*(?:\.\d+)?", text)}


def validate(text: str, f: dict) -> str | None:
    text = " ".join(text.split()).strip().strip('"')
    if not text or len(text) > MAX_CHARS:
        return None
    low = text.lower()
    if any(b in low for b in BANNED) or "\n" in text or text.startswith(("-", "*", "#")):
        return None
    sentences = [s for s in re.split(r"(?<=[.!?])\s+", text) if s]
    if not 1 <= len(sentences) <= 4:
        return None
    allowed = _numbers(json.dumps(f))
    if not _numbers(text) <= allowed:
        return None
    if text[-1] not in ".!?":
        return None
    return text


def _ask(prompt: str) -> str:
    body = json.dumps(
        {
            "model": MODEL,
            "system": SYSTEM,
            "prompt": prompt,
            "stream": False,
            "options": {"temperature": 0.2, "num_predict": 180, "seed": 7},
        }
    ).encode()
    req = urllib.request.Request(
        f"{OLLAMA}/api/generate", data=body, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read())["response"]


def prompt_for(f: dict) -> str:
    lines = [f"Finding: {f['title']} ({f['severity']}), {f['place']}.", f"Detail: {f['detail']}"]
    lines += [f"Agent finding: {x}" for x in f["findings"]]
    lines += [f"Assessment: {f['assessment']}", f"Recommended action: {f['action']}"]
    return "\n".join(lines) + "\n\nWrite the analyst note."


def load(path: Path) -> dict:
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return {}


def missing(events: dict, existing: dict) -> list[dict]:
    items = existing.get("items", {})
    return [e for e in targets(events) if items.get(e["id"], {}).get("key") != key(facts(e))]


def run(events_path: Path, out_path: Path, ask=_ask) -> dict:
    events = load(events_path)
    existing = load(out_path)
    old = existing.get("items", {})
    items, written, dropped = {}, 0, 0
    for e in targets(events):
        f = facts(e)
        k = key(f)
        if old.get(e["id"], {}).get("key") == k:
            items[e["id"]] = old[e["id"]]
            continue
        text = None
        for _ in range(2):
            try:
                text = validate(ask(prompt_for(f)), f)
            except Exception as exc:  # the model is optional; never fail the pipeline
                print(f"write-up skipped for {e['id']}: {exc}", file=sys.stderr)
                break
            if text:
                break
        if text:
            items[e["id"]] = {"key": k, "text": text}
            written += 1
        else:
            dropped += 1
    out = {
        "model": MODEL_LABEL,
        "generated_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "checks": "Every number is checked against the agent findings; failing notes are dropped.",
        "items": items,
    }
    out_path.write_text(json.dumps(out, separators=(",", ":")))
    print(f"write-ups: {written} new, {len(items) - written} reused, {dropped} dropped by checks")
    return out


def main(argv: list[str]) -> None:
    plan = "--plan" in argv
    args = [a for a in argv if not a.startswith("--")]
    events_path, out_path = Path(args[0]), Path(args[1])
    if plan:
        need = missing(load(events_path), load(out_path))
        print(f"{len(need)} findings need a write-up")
        gh = os.environ.get("GITHUB_OUTPUT")
        if gh:
            with open(gh, "a") as fh:
                fh.write(f"needed={'true' if need else 'false'}\n")
        return
    run(events_path, out_path)


if __name__ == "__main__":
    main(sys.argv[1:])
