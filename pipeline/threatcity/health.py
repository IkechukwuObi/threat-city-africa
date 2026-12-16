"""Source health: is each feed answering, and is anything new coming through it?

Run after a refresh:  python -m threatcity.health ../web/public/data

Every refresh adds one observation per source (did it answer, how many items, did the content
change). The running record lives in a private warehouse table, admin_health, that only the owner's
signed-in account can read, so the admin page can show each source's history without that detail
being on the public site. Without the Supabase secrets the record is printed and nothing is stored.

Status per source:
- failing:   three or more refreshes in a row without an answer
- degraded:  the last refresh got no answer
- quiet:     it answers, but nothing new has appeared for longer than that source normally goes
- healthy:   it answers and has produced something new within its normal window
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

KEEP = 96  # refreshes of history per source, about a day
FAILING_AFTER = 3

# What each source is for, and how long it normally goes without anything new (hours).
CATALOG: dict[str, tuple[str, str, float]] = {
    "Open blocklists": ("attack data", "Where attacks come from: the waves and the map", 2),
    "SANS ISC DShield": ("attack data", "The busiest scanning networks and ports", 24),
    "CISA KEV": (
        "vulnerabilities",
        "Vulnerabilities confirmed as exploited: the critical and high cases",
        96,
    ),
    "DB-IP Lite": ("enrichment", "Maps addresses to countries and cities", 24 * 45),
    "Information Regulator": ("official", "South African breach notices and regulator statements", 24 * 30),
    "SABRIC": ("official", "Bank fraud alerts", 24 * 30),
    "SA Government": ("official", "Government cyber announcements", 24 * 14),
    "MyBroadband": ("local news", "Local cyber stories", 48),
    "TechCentral": ("local news", "Local business and technology stories", 72),
    "ITWeb": ("local news", "Local enterprise security stories", 72),
    "BusinessTech": ("local news", "Local business cyber stories", 72),
    "Daily Maverick": ("local news", "National investigative and breach reporting", 72),
    "Moneyweb": ("local news", "Business and financial sector incidents", 72),
    "TimesLIVE": ("local news", "National news, including breach and fraud stories", 72),
    "DataBreaches.net": ("breach tracker", "Breach and extortion reports worldwide", 48),
    "Have I Been Pwned": ("breach tracker", "Breaches newly loaded into Have I Been Pwned", 24 * 7),
    "News24": ("local news", "Local breach and fraud stories", 48),
    "SANReN CSIRT": ("official", "South African academic CSIRT advisories", 24 * 14),
    "CISA advisories": ("world news", "US government advisories", 96),
    "BleepingComputer": ("world news", "Fast global breach and malware coverage", 24),
    "The Hacker News": ("world news", "Fast global cyber coverage", 24),
    "The Record": ("world news", "Global incident reporting", 48),
    "SecurityWeek": ("world news", "Global industry coverage", 48),
    "BBC News": ("world news", "Mainstream technology news", 72),
}


def _fp(*parts: object) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()[:16]


def observations(latest: dict, news: dict) -> list[dict]:
    """One row per source from what this refresh published."""
    out: list[dict] = []
    for f in latest.get("feeds", []):
        out.append(
            {
                "name": f["name"],
                "ok": f.get("mode") == "live",
                "count": f.get("rows"),
                "error": None if f.get("mode") == "live" else f"mode {f.get('mode')}",
                "fp": _fp(f.get("rows"), f.get("version")),
                "at": latest.get("generated_at"),
                # A feed that carries its own release date (CISA KEV) is judged by that date, the
                # same way the freshness check judges it, so the two health views agree.
                "data_date": _date_of(f.get("version")),
            }
        )
    by_outlet: dict[str, list[str]] = {}
    for i in news.get("items", []):
        by_outlet.setdefault(i.get("outlet"), []).append(i.get("id"))
    for f in news.get("feeds", []):
        ids = sorted(x for x in by_outlet.get(f["outlet"], []) if x)
        out.append(
            {
                "name": f["outlet"],
                "ok": bool(f.get("ok")),
                "count": f.get("items"),
                "error": f.get("error"),
                "fp": _fp(ids),
                "at": news.get("fetched_at"),
            }
        )
    return out


def _date_of(version: object) -> str | None:
    """2026.12.11 or 2026-12-11 as an ISO timestamp at midnight UTC, else None."""
    try:
        d = datetime.strptime(str(version).replace(".", "-")[:10], "%Y-%m-%d")
    except ValueError:
        return None
    return d.replace(tzinfo=UTC).isoformat()


def status_of(s: dict, now: datetime) -> str:
    if s["consecutive_failures"] >= FAILING_AFTER:
        return "failing"
    if s["consecutive_failures"] > 0:
        return "degraded"
    changed = s.get("last_change")
    # Judged at the last pull, so a stopped refresh shows as a refresh problem, not as every source
    # going quiet at once.
    seen = datetime.fromisoformat(s["last_attempt"]) if s.get("last_attempt") else now
    if changed and min(now, seen) - datetime.fromisoformat(changed) > timedelta(hours=s["expect_hours"]):
        return "quiet"
    return "healthy"


def merge(prior: dict | None, obs: list[dict], now: datetime, engine: dict | None = None) -> dict:
    sources: dict[str, dict] = dict((prior or {}).get("sources", {}))
    stamp = now.isoformat()
    for o in obs:
        kind, why, expect = CATALOG.get(o["name"], ("other", "", 72))
        s = sources.get(o["name"]) or {
            "first_seen": stamp,
            "history": "",
            "consecutive_failures": 0,
            "last_ok": None,
            "last_fail": None,
            "last_change": None,
            "fp": None,
        }
        # The same observation seen twice (the data file did not change) is not a new attempt.
        if o.get("at") and o["at"] == s.get("last_attempt_data_at"):
            sources[o["name"]] = s
            continue
        s.update(
            kind=kind, why=why, expect_hours=expect, count=o.get("count"), last_attempt_data_at=o.get("at")
        )
        s["last_attempt"] = stamp
        s["history"] = (s["history"] + ("1" if o["ok"] else "0"))[-KEEP:]
        if o["ok"]:
            s["consecutive_failures"], s["last_ok"], s["last_error"] = 0, stamp, None
            if o.get("data_date"):
                s["last_change"] = o["data_date"]
            elif s["fp"] is not None and s["fp"] != o["fp"]:
                s["last_change"] = stamp
            elif s["last_change"] is None:
                s["last_change"] = stamp  # first sight counts as the starting point
            s["fp"] = o["fp"]
        else:
            s["consecutive_failures"] += 1
            s["last_fail"], s["last_error"] = stamp, o.get("error") or "no answer"
        sources[o["name"]] = s
    for s in sources.values():
        s["status"] = status_of(s, now)
    counts: dict[str, int] = {}
    for s in sources.values():
        counts[s["status"]] = counts.get(s["status"], 0) + 1
    return {
        "generated_at": stamp,
        "sources": sources,
        "summary": counts,
        "engine": engine or (prior or {}).get("engine") or {},
    }


def _run_ok(r: dict) -> bool:
    """A recorded run passed when it says so, or when every step it lists passed."""
    if "ok" in r:
        return bool(r["ok"])
    steps = r.get("steps") or []
    return bool(steps) and all(st.get("ok") for st in steps)


def engine_from(ops: dict, now: datetime) -> dict:
    rel = ops.get("reliability", {})
    runs = [r for r in ops.get("runs", []) if r.get("at") and _run_ok(r)]
    # This refresh got far enough to write ops.json, so it counts as the latest success.
    cur = ops.get("current") or {}
    if cur.get("at") and _run_ok(cur):
        runs.append(cur)
    last = max((r["at"] for r in runs), default=None)
    age = None
    if last:
        age = round((now - datetime.fromisoformat(last.replace("Z", "+00:00"))).total_seconds() / 60)
    return {
        "runs_24h": rel.get("runs_24h"),
        "failed_24h": rel.get("failed_24h"),
        "last_success": last,
        "minutes_since_success": age,
        "last_run_seconds": cur.get("seconds"),
    }


def _load(path: Path) -> dict:
    try:
        return json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return {}


def main() -> None:
    data = Path(sys.argv[1] if len(sys.argv) > 1 else "../web/public/data")
    now = datetime.now(UTC)
    obs = observations(_load(data / "latest.json"), _load(data / "news.json"))
    engine = engine_from(_load(data / "ops.json"), now)
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    db, prior = None, None
    if url and key:
        from .warehouse import Rest

        db = Rest(url, key)
        got = db._go("GET", "admin_health", params={"select": "body", "id": "eq.sources"})
        prior = got[0]["body"] if got else None
    doc = merge(prior, obs, now, engine)
    if db:
        db.upsert("admin_health", [{"id": "sources", "body": doc, "updated_at": now.isoformat()}], "id")
    print(f"health: {doc['summary']}" + ("" if db else " (not stored: no warehouse secrets)"))


if __name__ == "__main__":
    main()
