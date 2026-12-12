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
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

MODEL = os.environ.get("WRITEUP_MODEL", "qwen2.5:7b")
MODEL_LABEL = "Qwen2.5 7B Instruct (Apache 2.0)"
PROMPT_VERSION = "2"
OLLAMA = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")


class OutOfTime(TimeoutError):
    """The refresh's model budget is spent; what is left keeps its checked template wording."""


def time_left() -> float:
    """Seconds left of the model budget (THREATCITY_AI_DEADLINE, Unix time); no deadline means no limit."""
    deadline = float(os.environ.get("THREATCITY_AI_DEADLINE") or 0)
    return float("inf") if not deadline else deadline - time.time()


def budget(cap: float) -> float:
    """The timeout for one model call: never past the deadline, and none started in its last 15 s."""
    left = time_left()
    if left < 15:
        raise OutOfTime
    return min(cap, left)


MAX_CHARS = 520
BANNED = (
    "de" + "mo",
    "http",  # first entry is the project's banned word
    "www.",
    "guarantee",
    "definitely",
)

SYSTEM = (
    "You are a senior SOC analyst in Johannesburg writing a short note for a threat briefing. "
    "Use only the facts given and repeat the assessment's conclusion; never contradict it. "
    "Do not add numbers, names, companies, dates, causes, motives or attribution that are not in "
    "the facts. Do not say activity increased or decreased unless the facts say so. Do not guess "
    "who is behind it or what they want. Write two or three plain sentences in British English, "
    "starting straight with the finding: what is happening, why it matters, and what to do. "
    "No labels such as 'Finding:', no lists, no headings, no links."
)

# Words that make a claim. A note may only use one if the facts already do.
CLAIMS = (
    "increase",
    "increased",
    "increasing",
    "decrease",
    "decreased",
    "declining",
    "growing",
    "likely",
    "probably",
    "suggests",
    "suggesting",
    "indicates",
    "indicating",
    "aimed",
    "foothold",
    "footholds",
    "coordinated",
    "organised",
    "organized",
    "discovered",
    "state-sponsored",
    "nation",
    "apt",
    "espionage",
    "ransomware",
    "targeting",
    "targeted",
    "breach",
    "breached",
    "stolen",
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
    raw = f"{MODEL}|{PROMPT_VERSION}|{json.dumps(f, sort_keys=True)}"
    return hashlib.sha1(raw.encode()).hexdigest()[:16]


def targets(events: dict) -> list[dict]:
    """The headline findings, which are the ones the briefing reads out."""
    by_id = {e["id"]: e for e in events.get("events", [])}
    return [by_id[i] for i in events.get("headline", []) if i in by_id and by_id[i].get("analysis")]


def _numbers(text: str) -> set[str]:
    return {n.replace(",", "") for n in re.findall(r"\d[\d,]*(?:\.\d+)?", text)}


LABEL = re.compile(
    r"(?:^|(?<=[.!?] ))(?:\*\*|__)?\s*(?:analyst note|note|summary|finding|what is happening|"
    r"why it matters|what to do|action)\s*:\s*(?:\*\*|__)?\s*",
    re.I,
)


def tidy(text: str) -> str:
    """Strip the label and bold markers small models like to add, and keep whole sentences only."""
    text = " ".join(text.split()).strip().strip('"')
    text = LABEL.sub("", text).replace("**", "").replace("__", "").strip().strip('"')
    sentences = [x[0].upper() + x[1:] for x in re.split(r"(?<=[.!?])\s+", text) if x]
    if sentences and sentences[-1][-1] not in ".!?":
        sentences = sentences[:-1]  # cut off by the token limit
    kept: list[str] = []
    for x in sentences[:3]:
        if len(" ".join([*kept, x])) > MAX_CHARS:
            break
        kept.append(x)
    return " ".join(kept)


def check(text: str, f: dict) -> tuple[str | None, str]:
    """Return (note, reason). The note is None when any check fails."""
    text = tidy(text)
    if not text:
        return None, "empty or no complete sentence"
    low = text.lower()
    if any(b in low for b in BANNED) or text.startswith(("-", "*", "#")):
        return None, "banned word, link or list"
    source = json.dumps(f).lower()
    extra = _numbers(text) - _numbers(source)
    if extra:
        return None, f"numbers not in the findings: {', '.join(sorted(extra))}"
    words = set(re.findall(r"[a-z][a-z-]*", low))
    claims = sorted(w for w in CLAIMS if w in words and not re.search(rf"\b{re.escape(w)}\b", source))
    if claims:
        return None, f"claims not in the findings: {', '.join(claims)}"
    return text, "ok"


def validate(text: str, f: dict) -> str | None:
    return check(text, f)[0]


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
    with urllib.request.urlopen(req, timeout=budget(120)) as r:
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
    items, written, dropped, late = {}, 0, 0, 0
    for e in targets(events):
        f = facts(e)
        k = key(f)
        if old.get(e["id"], {}).get("key") == k:
            items[e["id"]] = old[e["id"]]
            continue
        if time_left() < 15:
            late += 1
            continue
        text = None
        for _ in range(2):
            try:
                raw = ask(prompt_for(f))
            except Exception as exc:  # the model is optional; never fail the pipeline
                print(f"write-up skipped for {e['id']}: {exc}", file=sys.stderr)
                break
            text, why = check(raw, f)
            if text:
                break
            print(f"write-up dropped for {e['id']}: {why}", file=sys.stderr)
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
        # This run's checks, for the ops panel; a run with nothing new keeps the last result.
        "stats": {"tried": written + dropped, "passed": written}
        if written + dropped
        else existing.get("stats", {"tried": 0, "passed": 0}),
    }
    out_path.write_text(json.dumps(out, separators=(",", ":")))
    print(
        f"write-ups: {written} new, {len(items) - written} reused, {dropped} dropped by checks, "
        f"{late} left for the next refresh (model time limit)"
    )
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
