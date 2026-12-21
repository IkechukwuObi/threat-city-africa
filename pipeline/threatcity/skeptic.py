"""Mandla: the skeptic. Challenges every finding before it publishes, against a written checklist.

Mandla never writes a finding and never adds a fact. It only re-derives each claim from the records
this refresh fetched and lets the finding through when the record proves it. What fails is held
back (listed with its reasons, never shown as fact); a critical finding with one source behind it
is capped at high and marked single source.

The checklist (every finding, every refresh):
1. source_link     the finding links its public source over https
2. source_live     that link answers (live refreshes only; a 404, 410, 5xx or no answer fails)
3. claim_in_source the number or record in the finding is re-counted from the fetched feed
4. organisation    a company is named only when the source record names it
5. fresh           seen inside its freshness window
6. severity        the severity matches the scoring rule for its score
7. location        the place traces to the IP geolocation lookup, or the finding is global
8. ai_powered      "AI-powered" only when the source itself says so
9. corroborated    a critical finding needs two independent sources
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path

import polars as pl

from .gold import DSHIELD_BLOCK, _severity

NAME = "Mandla"

CHECKLIST = [
    ("source_link", "Links its public source over https"),
    ("source_live", "The source link answers"),
    ("claim_in_source", "The number or record is re-counted from the fetched feed"),
    ("organisation", "A company is named only when the source names it"),
    ("fresh", "Seen inside its freshness window"),
    ("severity", "Severity matches the scoring rule"),
    ("location", "The place traces to the IP lookup, or the finding is global"),
    ("ai_powered", "AI-powered only when the source says so"),
    ("corroborated", "A critical finding has two independent sources"),
]
# A finding that fails any of these is held; the rest only cap or note.
HARD = {"source_link", "source_live", "claim_in_source", "organisation", "fresh", "location", "ai_powered"}

AI_WORDS = re.compile(
    r"\b(AI[- ]powered|AI[- ]driven|AI[- ]generated|artificial intelligence|deepfakes?|LLMs?|"
    r"large language model|generative AI|GenAI)\b",
    re.I,
)
# The kind of evidence each finding rests on, shown with Mandla's verdict.
EVIDENCE = {
    "wave": "Threat feed (public blocklist)",
    "home": "Threat feed (public blocklist)",
    "network": "Sensor network (SANS ISC DShield)",
    "exploited": "Official advisory (CISA KEV)",
}
LIVE_WINDOW = timedelta(hours=1)
KEV_WINDOW = timedelta(days=14)
UA = "threat-city-pipeline/0.1 (portfolio research project)"

Probe = Callable[[str], "tuple[bool, str]"]


def http_probe(timeout: float = 8.0) -> Probe:
    """Ask each source link once per refresh. A refusal (401, 403, 429) still proves the page
    exists; a missing page, a server error or no answer does not."""
    import requests

    seen: dict[str, tuple[bool, str]] = {}

    def probe(url: str) -> tuple[bool, str]:
        for wait in (timeout, timeout * 2):  # one retry with more time before calling it dead
            if url in seen and seen[url][0]:
                break
            try:
                r = requests.get(url, timeout=wait, stream=True, headers={"User-Agent": UA})
                r.close()
                ok = r.status_code < 400 or r.status_code in (401, 403, 405, 429)
                seen[url] = (ok, f"answered {r.status_code}")
                if r.status_code in (404, 410):
                    break
            except requests.RequestException as e:
                seen[url] = (False, f"no answer ({type(e).__name__})")
        return seen[url]

    return probe


def _check(rule: str, passed: bool, detail: str) -> dict:
    return {"rule": rule, "passed": bool(passed), "detail": detail}


def _count(net: pl.DataFrame, iso2: str, category: str | None = None) -> int:
    f = pl.col("src_country") == iso2
    if category:
        f = f & (pl.col("finding_category") == category)
    return net.filter(f).height


def _independent(e: dict, net: pl.DataFrame, feed: dict) -> list[str]:
    """Independent feeds that back this finding (one maintainer counts once)."""
    found = {e.get("source_name") or "unknown"}
    iso2 = e.get("iso2")
    kind = e.get("kind")
    if kind in ("wave", "home") and iso2:
        if any(s.get("country") == iso2 for s in feed.get("subnets", [])):
            found.add(DSHIELD_BLOCK[0])
    if kind == "network" and iso2:
        if _count(net, iso2):
            found.add("blocklist.de")
    if kind == "exploited":
        # CISA KEV says it is exploited; the NVD record (the link) says what the flaw is.
        found = {"CISA KEV catalog", "NIST National Vulnerability Database"}
    # All blocklist.de lists come from one maintainer.
    names = {"blocklist.de" if "blocklist.de" in n else n for n in found}
    return sorted(names)


def check_event(
    e: dict,
    net: pl.DataFrame,
    feed: dict,
    vulns: pl.DataFrame,
    now: datetime,
    probe: Probe | None,
) -> dict:
    kind = e.get("kind")
    checks: list[dict] = []
    url = e.get("source_url") or ""

    checks.append(_check("source_link", url.startswith("https://"), url or "no link"))
    if probe and url.startswith("https://"):
        ok, why = probe(url)
        checks.append(_check("source_live", ok, why))
    else:
        checks.append(_check("source_live", True, "not asked on an offline run"))

    # 3. Re-count the claim from what this refresh fetched.
    metric = e.get("metric")
    if kind == "wave":
        n = _count(net, e.get("iso2") or "", e.get("category"))
        checks.append(_check("claim_in_source", n == metric, f"re-counted {n:,} against {metric}"))
    elif kind == "home":
        n = _count(net, "ZA")
        checks.append(_check("claim_in_source", n == metric, f"re-counted {n:,} against {metric}"))
    elif kind == "network":
        n = sum(
            int(s.get("attacks") or 0) for s in feed.get("subnets", []) if s.get("country") == e.get("iso2")
        )
        checks.append(_check("claim_in_source", n == metric, f"re-counted {n:,} against {metric}"))
    elif kind == "exploited":
        cve = e.get("cve") or ""
        rows = vulns.filter(pl.col("cve") == cve).height if cve else 0
        checks.append(
            _check("claim_in_source", rows > 0, f"{cve} {'is' if rows else 'is not'} in the KEV catalog")
        )
    else:
        checks.append(_check("claim_in_source", False, f"no way to re-count a {kind} finding"))

    org = e.get("organisation")
    if org:
        text = f"{e.get('source_text') or ''}"
        checks.append(_check("organisation", org.lower() in text.lower(), f"names {org}"))
    else:
        checks.append(_check("organisation", True, "names no company"))

    try:
        seen = datetime.fromisoformat(e["observed_at"])
        window = KEV_WINDOW if kind == "exploited" else LIVE_WINDOW
        age = now - seen
        checks.append(_check("fresh", -timedelta(minutes=5) <= age <= window, f"{age} old"))
    except (KeyError, TypeError, ValueError):
        checks.append(_check("fresh", False, "no time on the finding"))

    score = e.get("score")
    rule_sev = _severity(score) if isinstance(score, (int, float)) else None
    checks.append(_check("severity", rule_sev == e.get("severity"), f"score {score} gives {rule_sev}"))

    if e.get("global"):
        checks.append(_check("location", e.get("lat") is None, "global: no single place"))
    else:
        lat, lng = e.get("lat"), e.get("lng")
        ok = (
            isinstance(lat, (int, float))
            and isinstance(lng, (int, float))
            and -90 <= lat <= 90
            and -180 <= lng <= 180
            and e.get("precision") in ("province", "country")
            and bool(e.get("iso2"))
        )
        checks.append(_check("location", ok, f"{e.get('precision')} level, {e.get('iso2')}"))

    says_ai = bool(AI_WORDS.search(f"{e.get('title', '')} {e.get('detail', '')}"))
    src_ai = bool(AI_WORDS.search(e.get("source_text") or ""))
    checks.append(
        _check(
            "ai_powered",
            (not says_ai and not e.get("ai_powered")) or src_ai,
            "source says AI-powered" if src_ai else "makes no AI claim",
        )
    )
    e["ai_powered"] = bool(src_ai and (says_ai or e.get("ai_powered")))

    backers = _independent(e, net, feed)
    if e.get("severity") == "critical":
        checks.append(_check("corroborated", len(backers) >= 2, ", ".join(backers)))
    else:
        checks.append(_check("corroborated", True, f"not critical; {len(backers)} source(s)"))

    failed = [c["rule"] for c in checks if not c["passed"]]
    verdict = "held" if HARD & set(failed) else "capped" if "corroborated" in failed else "pass"
    return {"id": e["id"], "verdict": verdict, "failed": failed, "sources": backers, "checks": checks}


def check_story(n: dict, now: datetime, keep_hours: int) -> dict:
    """News items: a link, a time inside the window, and AI-powered only on the outlet's word."""
    checks = [_check("source_link", str(n.get("url", "")).startswith("https://"), n.get("outlet") or "")]
    try:
        age = now - datetime.fromisoformat(n["published"])
        checks.append(_check("fresh", age <= timedelta(hours=keep_hours), f"{age} old"))
    except (KeyError, TypeError, ValueError):
        checks.append(_check("fresh", False, "no publish time"))
    checks.append(_check("claim_in_source", bool(n.get("title")), "headline as the outlet wrote it"))
    n["ai_powered"] = bool(AI_WORDS.search(f"{n.get('title', '')} {n.get('summary', '')}"))
    failed = [c["rule"] for c in checks if not c["passed"]]
    return {"id": n.get("id"), "verdict": "held" if failed else "pass", "failed": failed, "checks": checks}


def review(
    events: dict,
    net: pl.DataFrame,
    feed: dict,
    vulns: pl.DataFrame,
    now: datetime,
    probe: Probe | None = None,
) -> dict:
    """Challenge every finding in place: held findings leave the board, single source criticals are
    capped at high. Returns Mandla's report."""
    verdicts = []
    kept, held = [], []
    for e in events["events"]:
        v = check_event(e, net, feed, vulns, now, probe)
        verdicts.append(v)
        e["evidence"] = EVIDENCE.get(e.get("kind"), "Threat feed")
        e["checks"] = {
            "by": NAME,
            "verdict": v["verdict"],
            "passed": sum(c["passed"] for c in v["checks"]),
            "total": len(v["checks"]),
            "sources": v["sources"],
        }
        if v["verdict"] == "held":
            held.append({"id": e["id"], "title": e.get("title"), "failed": v["failed"]})
            continue
        if v["verdict"] == "capped":
            e["severity"] = "high"
            e["score"] = min(e["score"], 84.0)
            e["single_source"] = True
        kept.append(e)
    events["events"] = kept
    ids = {e["id"] for e in kept}
    events["headline"] = [i for i in events.get("headline", []) if i in ids]
    events["held"] = held
    return {
        "agent": NAME,
        "generated_at": now.isoformat(),
        "checklist": [{"rule": r, "text": t, "holds": r in HARD} for r, t in CHECKLIST],
        "counts": {
            "checked": len(verdicts),
            "passed": sum(v["verdict"] == "pass" for v in verdicts),
            "capped": sum(v["verdict"] == "capped" for v in verdicts),
            "held": len(held),
        },
        "verdicts": verdicts,
    }


def review_news(stories: dict, now: datetime, keep_hours: int) -> list[dict]:
    verdicts, kept = [], []
    for n in stories.get("items", []):
        v = check_story(n, now, keep_hours)
        verdicts.append(v)
        if v["verdict"] == "pass":
            kept.append(n)
    stories["items"] = kept
    return verdicts


def write(path: Path, report: dict, news_verdicts: list[dict]) -> None:
    report = {**report, "news": news_verdicts}
    report["counts"]["news_held"] = sum(v["verdict"] == "held" for v in news_verdicts)
    path.write_text(json.dumps(report, separators=(",", ":"), default=str))
