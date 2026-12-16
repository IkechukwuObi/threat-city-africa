"""Lindela, the pipeline health analyst. Every refresh she checks each source and the refresh itself,
and opens a health case when something breaks or goes quiet, the way an analyst would for a dead
log source. A case moves only on what she sees: it opens on a failure or a long silence and closes,
with the reason written down, when the source answers or produces something new again.

Run inside the refresh (run.py) or alone:  python -m threatcity.lindela ../web/public/data

Writes sources.json for the public desk: each source with its status, the planned sources still
waiting on an account, the refresh gap, and the health cases. Private detail (raw errors over time)
stays in the admin table that health.py keeps.
"""

from __future__ import annotations

import json
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from . import health

AGENT = "Lindela"
LATE_AFTER = timedelta(minutes=45)  # a refresh is due every 15 minutes; 45 is three missed
KEEP_CLOSED = timedelta(hours=48)

GROUPS = [
    (
        "South African news",
        [
            "ITWeb",
            "MyBroadband",
            "TechCentral",
            "BusinessTech",
            "News24",
            "Daily Maverick",
            "Moneyweb",
            "TimesLIVE",
        ],
    ),
    ("South African official", ["SANReN CSIRT", "SABRIC", "Information Regulator", "SA Government"]),
    (
        "World news and advisories",
        [
            "CISA advisories",
            "BleepingComputer",
            "The Hacker News",
            "The Record",
            "SecurityWeek",
            "BBC News",
            "DataBreaches.net",
            "Have I Been Pwned",
        ],
    ),
    ("Attack data and exploited flaws", ["Open blocklists", "SANS ISC DShield", "CISA KEV", "DB-IP Lite"]),
]

# Built but switched off: each waits on a free account that only the owner can open.
PLANNED = [
    {
        "name": "Honeypot, Johannesburg",
        "why": "Probes against a sensor on a free cloud VM in Johannesburg: the live South African heartbeat",
        "waiting_on": "a free tier cloud account and the VM set up (docs/honeypot.md)",
    },
    {
        "name": "abuse.ch URLhaus",
        "why": "Malware download links, including ones hosted in South Africa",
        "waiting_on": "a free abuse.ch account and its Auth-Key",
    },
    {
        "name": "abuse.ch ThreatFox",
        "why": "Indicators of compromise shared by researchers",
        "waiting_on": "the same free abuse.ch Auth-Key",
    },
]

SAY = {
    "healthy": "answering",
    "quiet": "answering, nothing new for longer than usual",
    "degraded": "missed the last refresh",
    "failing": "failing",
}


def _hm(iso: str | None) -> str:
    if not iso:
        return "unknown"
    t = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(UTC)
    return t.strftime("%d %b %H:%M UTC")


def _gap(minutes: float) -> str:
    h, m = divmod(round(minutes), 60)
    return f"{h} h {m} min" if h else f"{m} min"


def _case_id(seq: dict, now: datetime) -> str:
    day = now.strftime("%Y%m%d")
    seq[day] = seq.get(day, 0) + 1
    return f"HC-{day}-{seq[day]:03d}"


def _open(
    cases: dict, seq: dict, key: str, title: str, severity: str, note: str, at: str, now: datetime
) -> dict:
    c = {
        "id": _case_id(seq, now),
        "key": key,
        "title": title,
        "severity": severity,
        "state": "Open",
        "opened_at": at,
        "updated_at": at,
        "owner": AGENT,
        "history": [{"at": at, "agent": AGENT, "state": "Open", "note": note}],
    }
    cases[key] = c
    return c


def _close(c: dict, reason: str, at: str) -> None:
    c["state"] = "Closed"
    c["close_reason"] = reason
    c["updated_at"] = at
    c["history"].append({"at": at, "agent": AGENT, "state": "Closed", "note": f"Closed: {reason}."})


def build(prev: dict, latest: dict, news: dict, now: datetime, run_at: str | None = None) -> dict:
    at = now.isoformat()
    state = health.merge(prev.get("state"), health.observations(latest, news), now)
    src = state["sources"]
    routes = {f["outlet"]: f for f in news.get("feeds", [])}
    seq = {
        k: v for k, v in (prev.get("seq") or {}).items() if k >= (now - timedelta(days=3)).strftime("%Y%m%d")
    }
    cases = {c["key"]: c for c in prev.get("cases", []) if c.get("state") == "Open"}
    closed = [c for c in prev.get("cases", []) if c.get("state") == "Closed"]

    # 1. Each source: open on failure or long silence, close when it recovers.
    for name, s in src.items():
        st = s["status"]
        key = f"source:{name}"
        c = cases.get(key)
        r = routes.get(name) or {}
        if st == "failing" and not c:
            c = _open(
                cases,
                seq,
                key,
                f"{name} feed failing",
                "medium",
                f"Opened: no answer on {s['consecutive_failures']} refreshes in a row "
                f"({s.get('last_error') or 'no answer'}). "
                "The desk carries on without it; its stories are missing until it answers.",
                at,
                now,
            )
        elif st == "quiet" and not c:
            c = _open(
                cases,
                seq,
                key,
                f"{name} has gone quiet",
                "low",
                f"Opened: it answers, but nothing new since {_hm(s.get('last_change'))}, "
                f"longer than its usual {s['expect_hours']:.0f} hours.",
                at,
                now,
            )
        elif c and st == "healthy":
            how = f" through {r['route']}" if r.get("route") else ""
            _close(c, f"{name} answered again at {_hm(at)}{how} with fresh data", at)
            closed.append(cases.pop(key))
        elif c and st == "failing":
            c["updated_at"] = at
            c["fails"] = s["consecutive_failures"]
    # A source that answers only through a fallback route is noted on the source, not a case.

    # 2. The refresh itself: a gap since the previous run is an incident, closed by this run.
    gap = None
    before = prev.get("run_at")
    if before and run_at:
        gap = (datetime.fromisoformat(run_at) - datetime.fromisoformat(before)).total_seconds() / 60
        if gap > LATE_AFTER.total_seconds() / 60:
            c = _open(
                cases,
                seq,
                f"refresh:{before}",
                f"Refresh stopped for {_gap(gap)}",
                "high" if gap > 240 else "medium",
                f"Opened: the refresh after {_hm(before)} did not run for {_gap(gap)}. "
                "Data on the desk went stale for that time.",
                at,
                now,
            )
            _close(c, f"the refresh ran again at {_hm(run_at)}", at)
            closed.append(cases.pop(c["key"]))

    # 3. What the public desk shows.
    groups = []
    for title, names in GROUPS:
        items = []
        for n in names:
            s = src.get(n)
            if not s:
                continue
            r = routes.get(n) or {}
            items.append(
                {
                    "name": n,
                    "status": s["status"],
                    "say": SAY.get(s["status"], s["status"]),
                    "count": s.get("count"),
                    "why": s.get("why"),
                    "last_ok": s.get("last_ok"),
                    "last_new": s.get("last_change"),
                    "fails": s.get("consecutive_failures", 0),
                    "error": s.get("last_error"),
                    "route": r.get("route"),
                    "history": (s.get("history") or "")[-12:],
                }
            )
        groups.append({"name": title, "items": items})
    groups.append(
        {
            "name": "Planned, switched off",
            "items": [{**p, "status": "planned", "say": "waiting on " + p["waiting_on"]} for p in PLANNED],
        }
    )
    keep_closed = [c for c in closed if now - datetime.fromisoformat(c["updated_at"]) <= KEEP_CLOSED]
    open_cases = sorted(
        cases.values(), key=lambda c: ({"high": 0, "medium": 1}.get(c["severity"], 2), c["opened_at"])
    )
    counts: dict[str, int] = {}
    for s in src.values():
        counts[s["status"]] = counts.get(s["status"], 0) + 1
    bad = [n for n, s in src.items() if s["status"] in ("failing", "degraded")]
    action = (
        f"Checked {len(src)} sources and the refresh: {counts.get('healthy', 0)} healthy, "
        f"{counts.get('quiet', 0)} quiet, {len(bad)} failing"
        + (f" ({', '.join(sorted(bad))})" if bad else "")
        + f"; {len(open_cases)} health case{'' if len(open_cases) == 1 else 's'} open."
    )
    return {
        "generated_at": at,
        "run_at": run_at or at,
        "agent": {"name": AGENT, "role": "Pipeline health analyst", "action": action},
        "groups": groups,
        "counts": counts,
        "refresh": {"previous": before, "gap_minutes": round(gap) if gap is not None else None},
        "cases": open_cases + sorted(keep_closed, key=lambda c: c["updated_at"], reverse=True)[:10],
        "seq": seq,
        "state": state,
    }


def run(data: Path, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)

    def load(name: str) -> dict:
        try:
            return json.loads((data / name).read_text())
        except (OSError, json.JSONDecodeError):
            return {}

    latest, news = load("latest.json"), load("news.json")
    out = build(load("sources.json"), latest, news, now, latest.get("generated_at"))
    (data / "sources.json").write_text(json.dumps(out, separators=(",", ":"), default=str))
    return out


if __name__ == "__main__":
    out = run(Path(sys.argv[1] if len(sys.argv) > 1 else "../web/public/data"))
    print(f"lindela: {out['agent']['action']}")
