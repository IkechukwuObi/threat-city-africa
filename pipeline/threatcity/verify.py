"""Qiniso: checks every desk line against the records this refresh fetched, before it is spoken.

A finding's evidence is its event (the counts, the place, the source list), the analysis numbers
behind it (baseline, overlap, South African share) and its case. A news story's evidence is the
headline, summary, outlet and date Indaba fetched. A line passes when:

- every number in it is in the evidence, or is a rounding or a simple calculation of it
  (a percentage, a share, how many days or hours ago);
- every name in it (a capitalised word that does not start a sentence) is in the evidence, is an
  agent's call sign, or is part of the desk's own fixed wording;
- its evidence link is the segment's own source;
- it adds no trend or certainty word ("rising", "likely") that the evidence does not carry.

A line that fails is struck out. If the open model wrote it, the checked template line takes its
place instead. If the headline itself fails, the whole segment is dropped. Qiniso then says
on air how many lines it checked, against how many sources, and how many it struck.
"""

from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path

from .analyst import SPOKEN_ACTION
from .desk import CATEGORY, CITIZEN, SHORT, TOPIC_ADVICE, _n
from .roster import BY_ID
from .writeup import CLAIMS

ALWAYS_OK = {"I", "South", "Africa", "African", "Africans", "CISA", "SOC", "POPIA", "CSIRT", "VPN"}
STATIC = " ".join([*CITIZEN.values(), *SPOKEN_ACTION.values(), *TOPIC_ADVICE.values(), *SHORT.values()])
# Words the desk's own templates use; they carry no fact of their own.
TEMPLATE_WORDS = {"Breaking", "Rated", "Next", "Closer", "Logged", "Case", "My", "Here", "Do", "From"}
# What each baseline state lets a line say about the trend.
STATE_WORDS = {
    "spike": "spike rising increase",
    "rising": "rising increasing increase growing",
    "falling": "falling easing fading declining decrease",
    "steady": "steady flat persistent",
}
NUM = re.compile(r"\d[\d,]*(?:\.\d+)?")


def _numbers(text: str) -> set[str]:
    return {n.replace(",", "").rstrip(".") for n in NUM.findall(text)}


def _names(text: str) -> set[str]:
    out = set()
    for sentence in re.split(r"(?<=[.!?:])\s+", text):
        words = re.findall(r"[A-Za-z][\w'-]*", sentence)
        out |= {w for w in words[1:] if w[0].isupper()}
    return out


def _walk(x) -> list[float]:
    if isinstance(x, bool):
        return []
    if isinstance(x, int | float):
        return [x]
    if isinstance(x, dict):
        return [v for y in x.values() for v in _walk(y)]
    if isinstance(x, list):
        return [v for y in x for v in _walk(y)]
    return []


def _renders(v: float) -> set[str]:
    out = {str(v), str(round(v)), f"{v:.0f}", f"{v:.1f}"}
    out |= _numbers(_n(v))
    return {o.replace(",", "") for o in out}


def _ago_numbers(iso: str | None, now: datetime) -> set[str]:
    if not iso:
        return set()
    try:
        d = datetime.fromisoformat(iso)
    except ValueError:
        return set()
    secs = max(0, (now - d).total_seconds())
    days = (now.date() - d.date()).days
    return {str(int(secs // 3600)), str(int(secs // 86400)), str(days)}


def _finding_evidence(e: dict, case: dict | None, now: datetime) -> tuple[str, set[str], set[str]]:
    """Text to match names in, allowed numbers, allowed links."""
    a = e.get("analysis") or {}
    facts = {k: v for k, v in e.items() if k not in ("analysis",)}
    facts["analysis"] = {k: a.get(k) for k in ("anomaly", "behaviour", "za_sources", "z", "trend")}
    if case:
        facts["case"] = case
    text = json.dumps(facts, default=str)
    nums = _numbers(text)
    for v in _walk(facts):
        nums |= _renders(v)
    an = a.get("anomaly") or {}
    if an.get("median"):
        nums.add(str(abs(round(100 * (an["value"] - an["median"]) / an["median"]))))
    b = a.get("behaviour") or {}
    if b.get("sources"):
        nums.add(str(round(100 * b.get("multi_vector", 0) / b["sources"])))
    nums |= _ago_numbers(e.get("observed_at"), now)
    words = f"{text} {CATEGORY.get(e.get('category') or '', '')} {STATE_WORDS.get(an.get('state') or '', '')}"
    links = {u for u in [e.get("source_url")] if u}
    return words, nums, links


def _news_evidence(n: dict, now: datetime) -> tuple[str, set[str], set[str]]:
    text = " ".join(str(n.get(k, "")) for k in ("title", "summary", "outlet", "published", "topic"))
    return text, _numbers(text) | _ago_numbers(n.get("published"), now), {n["url"]}


def check_line(line: dict, evidence: tuple[str, set[str], set[str]]) -> str | None:
    """None when the line holds up, otherwise the reason it was struck."""
    words, nums, links = evidence
    text = line["text"]
    extra = _numbers(text) - nums - _numbers(STATIC)
    if extra:
        return "numbers not in the sources: " + ", ".join(sorted(extra))
    ev_text = f"{words} {STATIC}"
    low_ev = ev_text.lower()
    callsigns = {r[1] for r in BY_ID.values()}
    names = sorted(
        w
        for w in _names(text)
        if w not in ALWAYS_OK and w not in callsigns and w not in TEMPLATE_WORDS and w not in ev_text
    )
    if names:
        return "names not in the sources: " + ", ".join(names)
    said = set(re.findall(r"[a-z][a-z-]*", text.lower()))
    claims = sorted(c for c in CLAIMS if c in said and not re.search(rf"\b{re.escape(c)}\b", low_ev))
    if claims:
        return "claims the sources do not make: " + ", ".join(claims)
    cite = line.get("cite")
    if cite and cite["url"] not in links:
        return "evidence link is not this item's source"
    return None


def run(desk: dict, events: dict, news: list[dict], soc: dict, now: datetime) -> dict:
    """Check every line in place; returns Qiniso's tally, also stored on the desk."""
    by_event = {e["id"]: e for e in events.get("events", [])}
    by_news = {n["id"]: n for n in news}
    cases = {c["event_id"]: c for c in soc.get("cases", [])}
    checked = struck = restored = 0
    reasons: list[str] = []
    sources: set[str] = set()
    kept = []
    for seg in desk["segments"]:
        if seg["kind"] == "finding":
            rec = by_event.get(seg.get("event_id") or seg["id"])
            ev = _finding_evidence(rec, cases.get(rec["id"]), now) if rec else None
        else:
            rec = by_news.get(seg["id"])
            ev = _news_evidence(rec, now) if rec else None
        if ev is None:
            reasons.append(f"{seg['id']}: no fetched record behind it")
            struck += len(seg["lines"])
            checked += len(seg["lines"])
            continue
        sources |= ev[2]
        lines = []
        ai_lines = sum(1 for x in seg["lines"] if x.get("was"))
        back = 0
        for i, line in enumerate(seg["lines"]):
            checked += 1
            why = check_line(line, ev)
            if why and line.get("was"):
                line["text"] = line.pop("was")
                line.pop("notes", None)
                restored += 1
                back += 1
                why = check_line(line, ev)
            line.pop("was", None)
            if why:
                struck += 1
                reasons.append(f"{seg['id']} ({line['agent']}): {why}")
                if i == 0:
                    lines = []
                    break
                continue
            lines.append(line)
        if ai_lines and back == ai_lines:
            seg.pop("fresh", None)
        if not lines:
            continue
        seg["lines"] = lines
        seg["verified"] = True
        kept.append(seg)
    desk["segments"] = kept
    prev = desk.get("audit") or {}
    # A second pass (after the open model) adds to the first one's tally rather than hiding it.
    checked += prev.get("struck", 0)
    struck += prev.get("struck", 0)
    desk["audit"] = tally(checked, len(sources), struck, restored, prev.get("reasons", []) + reasons)
    return desk["audit"]


def tally(checked: int, n_src: int, struck: int, restored: int, reasons: list[str]) -> dict:
    if struck:
        text = (
            f"Before air I checked {checked} lines against {n_src} fetched sources. "
            f"I struck {struck} that I could not trace, so you will not hear them."
        )
    else:
        text = f"Before air I checked {checked} lines against {n_src} fetched sources. Every one traced back."
    return {
        "checked": checked,
        "sources": n_src,
        "struck": struck,
        "restored": restored,
        "passed": checked - struck,
        "pass_rate": round((checked - struck) / checked, 3) if checked else 1.0,
        "reasons": reasons[:12],
        "line": {"agent": "auditor", "text": text},
    }


def run_dir(desk: dict, data_dir: Path, now: datetime) -> dict:
    """Re-check a desk using the records saved beside it (after the open model's rewrite)."""

    def load(name: str, default):
        try:
            return json.loads((data_dir / name).read_text())
        except (OSError, json.JSONDecodeError):
            return default

    news = load("news.json", {"items": []}).get("items", [])
    return run(desk, load("events.json", {"events": []}), news, load("soc.json", {}), now)
