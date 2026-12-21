"""Data quality tests and the freshness check, run on what a refresh is about to publish.

python -m threatcity.quality ../web/public/data

Tests (a failure stops the refresh publishing, so the site keeps the last good data):
- schema: every finding and story carries its required fields with the right types
- nulls: no empty id, title, severity or source link
- duplicates: no finding or story id twice
- geo: coordinates inside the globe, and only on findings that have a place
- source link: every finding and story links its source over https
- skeptic: Mandla ran, and nothing it held reached the board

Freshness (a stale feed is reported loudly as an error on the run and on the ops panel, but does
not stop the other feeds publishing):
- the refresh itself, the open blocklists, DShield, CISA KEV and the news desk each have a window.
"""

from __future__ import annotations

import json
import os
import re
import sys
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from .config import CACHE_DIR

EVENT_FIELDS = {
    "id": str,
    "kind": str,
    "score": (int, float),
    "severity": str,
    "title": str,
    "source_name": str,
    "source_url": str,
    "observed_at": str,
}
STORY_FIELDS = {"id": str, "title": str, "outlet": str, "url": str, "published": str}
SEVERITIES = {"critical", "high", "medium", "low"}

# How old each feed may be before it counts as stale.
WINDOWS = {
    "refresh": timedelta(minutes=45),
    "blocklists": timedelta(minutes=45),
    "dshield": timedelta(hours=3),
    "kev": timedelta(days=4),  # CISA updates on working days
    "news": timedelta(minutes=45),
}


def _result(name: str, passed: bool, failing: int = 0, detail: str = "", kind: str = "test") -> dict:
    return {"check": name, "kind": kind, "passed": bool(passed), "failing_rows": failing, "detail": detail}


def _load(path: Path):
    try:
        return json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return None


def _ts(s) -> datetime | None:
    try:
        return datetime.fromisoformat(s) if s else None
    except (TypeError, ValueError):
        return None


def tests(events: dict | None, news: dict | None, skeptic: dict | None) -> list[dict]:
    out: list[dict] = []
    if not events or not isinstance(events.get("events"), list) or not events["events"]:
        return [_result("schema: findings", False, 1, "events.json is missing or empty")]
    evs, items = events["events"], (news or {}).get("items", [])

    bad = [e.get("id") for e in evs if any(not isinstance(e.get(k), t) for k, t in EVENT_FIELDS.items())]
    bad += [e.get("id") for e in evs if e.get("severity") not in SEVERITIES]
    out.append(_result("schema: findings", not bad, len(bad), ", ".join(map(str, bad[:5]))))
    bad = [n.get("id") for n in items if any(not isinstance(n.get(k), t) for k, t in STORY_FIELDS.items())]
    out.append(_result("schema: stories", not bad, len(bad), ", ".join(map(str, bad[:5]))))

    empty = [e.get("id") for e in evs if not all(e.get(k) for k in ("id", "title", "severity", "source_url"))]
    out.append(_result("nulls: findings", not empty, len(empty), ", ".join(map(str, empty[:5]))))

    for name, ids in (("findings", [e.get("id") for e in evs]), ("stories", [n.get("id") for n in items])):
        dup = sorted({i for i in ids if ids.count(i) > 1}, key=str)
        out.append(_result(f"duplicates: {name}", not dup, len(dup), ", ".join(map(str, dup[:5]))))

    def bad_geo(e: dict) -> bool:
        lat, lng = e.get("lat"), e.get("lng")
        if e.get("global"):
            return lat is not None or lng is not None
        return not (
            isinstance(lat, (int, float))
            and isinstance(lng, (int, float))
            and -90 <= lat <= 90
            and -180 <= lng <= 180
        )

    geo = [e.get("id") for e in evs if bad_geo(e)]
    out.append(_result("geo: coordinates", not geo, len(geo), ", ".join(map(str, geo[:5]))))

    # CVE numbers come straight from CISA's catalogue (Mandla re-checks each against it); this catches
    # a malformed one before it reaches the board.
    cves = [
        e.get("id")
        for e in evs
        if e.get("kind") == "exploited" and not re.fullmatch(r"CVE-\d{4}-\d{4,}", str(e.get("cve", "")))
    ]
    out.append(_result("cve: well formed", not cves, len(cves), ", ".join(map(str, cves[:5]))))

    links = [e.get("id") for e in evs if not str(e.get("source_url", "")).startswith("https://")]
    links += [n.get("id") for n in items if not str(n.get("url", "")).startswith("https://")]
    out.append(_result("source link: https", not links, len(links), ", ".join(map(str, links[:5]))))

    if not skeptic:
        out.append(_result("skeptic: ran", False, 1, "no skeptic.json from Mandla"))
    else:
        held = {h["id"] for h in events.get("held", [])}
        leaked = [e["id"] for e in evs if e["id"] in held or (e.get("checks") or {}).get("verdict") == "held"]
        unchecked = [e["id"] for e in evs if not e.get("checks")]
        out.append(
            _result("skeptic: nothing held reached the board", not leaked, len(leaked), ", ".join(leaked))
        )
        out.append(
            _result("skeptic: every finding checked", not unchecked, len(unchecked), ", ".join(unchecked))
        )
    return out


def freshness(
    latest: dict | None, news: dict | None, kev: dict | None, now: datetime, cache: Path
) -> list[dict]:
    out: list[dict] = []

    def fresh(name: str, at: datetime | None, extra: str = "") -> None:
        if at is None:
            out.append(_result(f"freshness: {name}", False, 1, "no timestamp" + extra, "freshness"))
            return
        age = now - at
        ok = age <= WINDOWS[name]
        mins = int(age.total_seconds() // 60)
        when = f"{mins} min old" if mins < 180 else f"{mins // 60} h old"
        out.append(_result(f"freshness: {name}", ok, 0 if ok else 1, when + extra, "freshness"))

    gen = _ts((latest or {}).get("generated_at"))
    fresh("refresh", gen)
    feeds = {f.get("id"): f for f in (latest or {}).get("feeds", [])}
    bl = feeds.get("blocklists") or {}
    fresh(
        "blocklists",
        gen if bl.get("rows") and bl.get("mode") == "live" else None,
        f", {bl.get('rows') or 0} rows",
    )
    ds = _load(cache / "dshield.json") or {}
    fresh("dshield", _ts(ds.get("fetched_at")))
    try:
        v = date.fromisoformat(str((kev or {}).get("catalog_version", "")).replace(".", "-"))
        fresh("kev", datetime(v.year, v.month, v.day, tzinfo=UTC), f", catalogue {v}")
    except ValueError:
        fresh("kev", None)
    n = news or {}
    ok_feeds = sum(1 for f in n.get("feeds", []) if f.get("ok"))
    fresh(
        "news",
        None if n.get("stale") else _ts(n.get("fetched_at")),
        f", {ok_feeds} of {len(n.get('feeds', []))} outlets answered",
    )
    return out


def run(data_dir: Path, now: datetime | None = None, cache: Path = CACHE_DIR) -> dict:
    now = now or datetime.now(UTC)
    events = _load(data_dir / "events.json")
    news = _load(data_dir / "news.json")
    results = tests(events, news, _load(data_dir / "skeptic.json"))
    results += freshness(_load(data_dir / "latest.json"), news, _load(data_dir / "kev.json"), now, cache)
    failed_tests = [r for r in results if r["kind"] == "test" and not r["passed"]]
    stale = [r for r in results if r["kind"] == "freshness" and not r["passed"]]
    report = {
        "generated_at": now.replace(microsecond=0).isoformat(),
        "passed": not failed_tests,
        "stale": [r["check"].split(": ", 1)[1] for r in stale],
        "results": results,
    }
    (data_dir / "quality.json").write_text(json.dumps(report, separators=(",", ":")))
    return report


def _annotate(report: dict) -> None:
    """Loud on the run page: an error annotation for each failure, and a table in the job summary."""
    for r in report["results"]:
        if not r["passed"]:
            title = "Stale feed" if r["kind"] == "freshness" else "Data quality test failed"
            print(f"::error title={title}::{r['check']}: {r['detail']}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        rows = "\n".join(
            f"| {'pass' if r['passed'] else 'FAIL'} | {r['check']} | {r['detail']} |"
            for r in report["results"]
        )
        with open(summary, "a") as f:
            f.write(f"### Data quality\n\n| Result | Check | Detail |\n|---|---|---|\n{rows}\n")


def main() -> None:
    data_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("../web/public/data")
    report = run(data_dir)
    _annotate(report)
    n = len(report["results"])
    ok = sum(r["passed"] for r in report["results"])
    print(f"quality: {ok} of {n} checks passed; stale feeds: {', '.join(report['stale']) or 'none'}")
    if not report["passed"]:
        print("quality: a data test failed, so this refresh will not publish")
        sys.exit(1)


if __name__ == "__main__":
    main()
