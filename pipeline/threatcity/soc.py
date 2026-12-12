"""The SOC desk: every refresh, a chain of agents does the work a security operations centre does,
logs what it did, and hands off to the next agent. Cases persist between refreshes in soc.json and
move through states as the evidence changes.

Ingestion > Normalisation > Enrichment > Anomaly > Behaviour > Triage > Case manager > Hunt >
Response > Briefing.

All of it is deterministic: rules, statistics and the analyst agents in analyst.py. The log says
exactly what each agent did with this refresh's data.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path

import polars as pl

from .analyst import _types, robust_z

STATES = ["New", "Triaged", "Investigating", "Response recommended", "Monitoring"]
STAGES = [*STATES, "Closed"]

# Who is accountable for a case in each state, and what happens next.
OWNER = {
    "New": "Case manager",
    "Triaged": "Triage agent",
    "Investigating": "Hunt agent",
    "Response recommended": "Response agent",
    "Monitoring": "Case manager",
    "Closed": "Case manager",
}
NEXT = {
    "New": ("Triage agent", "Score and rank the finding."),
    "Triaged": ("Hunt agent", "Widen the hunt to related sources if it is still on the feeds next refresh."),
    "Investigating": (
        "Response agent",
        "Issue a containment recommendation if it is still on the feeds next refresh.",
    ),
    "Response recommended": ("Case manager", "Move to monitoring and watch for change."),
    "Monitoring": (
        "Case manager",
        "Close after two refreshes off the feeds; reopen as a new case if it returns.",
    ),
    "Closed": (None, "No further action."),
}


def accountable(c: dict) -> dict:
    """Add the owning agent, the next step, how far along the case is, and the hand-off count."""
    nxt_agent, nxt = NEXT.get(c["state"], (None, ""))
    agents = [h["agent"] for h in c["history"]]
    c["owner"] = OWNER.get(c["state"], "Case manager")
    c["next_agent"] = nxt_agent
    c["next_step"] = nxt
    c["stage"] = STAGES.index(c["state"]) if c["state"] in STAGES else 0
    c["handoffs"] = sum(1 for a, b in zip(agents, agents[1:], strict=False) if a != b)
    return c


CLOSE_AFTER_MISSES = 2
KEEP_CLOSED = timedelta(hours=24)
MAX_CASES = 60


def _load(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text())
        except json.JSONDecodeError:
            pass
    return {"cases": [], "seq": {}}


def _case_id(seq: dict, now: datetime) -> str:
    day = now.strftime("%Y%m%d")
    seq[day] = seq.get(day, 0) + 1
    return f"TC-{day}-{seq[day]:03d}"


def update_cases(prev: dict, events: list[dict], now: datetime) -> tuple[list[dict], dict, dict]:
    """Open, advance and close cases. Returns (cases, seq, tally)."""
    at = now.isoformat()
    seq = {k: v for k, v in prev.get("seq", {}).items() if k >= (now - timedelta(days=2)).strftime("%Y%m%d")}
    cases = {c["event_id"]: c for c in prev.get("cases", [])}
    live = {e["id"]: e for e in events}
    tally = {"opened": 0, "advanced": 0, "closed": 0}

    for eid, e in live.items():
        c = cases.get(eid)
        if c is None or c["state"] == "Closed":
            c = {
                "id": _case_id(seq, now),
                "event_id": eid,
                "title": e["title"],
                "severity": e["severity"],
                "place": e.get("city") or e.get("country") or "Global",
                "opened_at": at,
                "missed": 0,
                "history": [
                    {
                        "at": at,
                        "state": "New",
                        "agent": "Case manager",
                        "note": "Case opened from a new finding.",
                    }
                ],
            }
            cases[eid] = c
            tally["opened"] += 1
            c["state"] = "Triaged"
            c["history"].append(
                {
                    "at": at,
                    "state": "Triaged",
                    "agent": "Triage agent",
                    "note": f"Scored {e['score']:.0f}, {e['severity']}.",
                }
            )
            if e["severity"] == "critical":
                c["state"] = "Response recommended"
                c["history"].append(
                    {
                        "at": at,
                        "state": "Response recommended",
                        "agent": "Response agent",
                        "note": "Critical, so escalated straight to response.",
                    }
                )
        else:
            c["missed"] = 0
            i = STATES.index(c["state"]) if c["state"] in STATES else 1
            if i < len(STATES) - 1:
                nxt = STATES[i + 1]
                agent = {
                    "Investigating": "Hunt agent",
                    "Response recommended": "Response agent",
                    "Monitoring": "Case manager",
                }[nxt]
                note = {
                    "Investigating": "Still on the feeds; widened the hunt to related sources.",
                    "Response recommended": "Recommended action issued.",
                    "Monitoring": "Action issued; watching for change.",
                }[nxt]
                c["state"] = nxt
                c["history"].append({"at": at, "state": nxt, "agent": agent, "note": note})
                tally["advanced"] += 1
            if c["severity"] != e["severity"]:
                c["history"].append(
                    {
                        "at": at,
                        "state": c["state"],
                        "agent": "Triage agent",
                        "note": f"Severity changed from {c['severity']} to {e['severity']}.",
                    }
                )
                c["severity"] = e["severity"]
        c["title"] = e["title"]
        c["updated_at"] = at
        trend = (e.get("analysis") or {}).get("trend")
        if trend:
            c["trend"] = trend

    for eid, c in cases.items():
        if eid in live or c["state"] == "Closed":
            continue
        c["missed"] = c.get("missed", 0) + 1
        if c["missed"] >= CLOSE_AFTER_MISSES:
            c["state"] = "Closed"
            c["updated_at"] = at
            c["history"].append(
                {
                    "at": at,
                    "state": "Closed",
                    "agent": "Case manager",
                    "note": "Off the feeds for two refreshes, so closed.",
                }
            )
            tally["closed"] += 1

    keep = [
        c
        for c in cases.values()
        if c["state"] != "Closed" or now - datetime.fromisoformat(c["updated_at"]) <= KEEP_CLOSED
    ]
    for c in keep:
        c["history"] = c["history"][-8:]
        accountable(c)
    order = {"critical": 0, "high": 1, "medium": 2}
    keep.sort(key=lambda c: (c["state"] == "Closed", order.get(c["severity"], 3), c["opened_at"]))
    return keep[:MAX_CASES], seq, tally


def build(
    path: Path,
    events: dict,
    net: pl.DataFrame,
    vulns: pl.DataFrame,
    history: dict,
    latest: dict,
    now: datetime,
) -> dict:
    prev = _load(path)
    evs = events["events"]
    cases, seq, tally = update_cases(prev, evs, now)
    at = now.isoformat()

    feeds = (
        sorted(set(net.get_column("metadata_feed").drop_nulls().to_list()))
        if "metadata_feed" in net.columns
        else []
    )
    located = net.filter(pl.col("src_country") != "ZZ").height
    city = sum(1 for e in evs if e.get("precision") == "city")

    scores = {iso: robust_z(s) for iso, s in history.get("series", {}).items() if not iso.startswith("_")}
    spikes = sorted((iso for iso, z in scores.items() if z and z["state"] == "spike"))
    rising = sorted((iso for iso, z in scores.items() if z and z["state"] == "rising"))
    scored = sum(1 for z in scores.values() if z)

    multi = net.filter(_types(net) >= 2).height
    za = net.filter(pl.col("src_country") == "ZA")
    za_multi = za.filter(_types(za) >= 2).height

    sev = {s: sum(1 for e in evs if e["severity"] == s) for s in ("critical", "high", "medium")}
    actions = sum(1 for e in evs if (e.get("analysis") or {}).get("action"))
    open_cases = sum(1 for c in cases if c["state"] != "Closed")

    owns: dict[str, int] = {}
    for c in cases:
        if c["state"] != "Closed":
            owns[c["owner"]] = owns.get(c["owner"], 0) + 1

    def agent(name: str, role: str, action: str, handoff: str | None) -> dict:
        return {
            "name": name,
            "role": role,
            "action": action,
            "at": at,
            "handoff": handoff,
            "owns": owns.get(name, 0),
        }

    baseline = (
        f"{len(spikes)} spikes and {len(rising)} rising trends across {scored} countries with a baseline"
        if scored
        else "Baselines still building; no spike calls yet"
    )
    agents = [
        agent(
            "Ingestion agent",
            "Collects threat intelligence",
            f"Pulled {net.height:,} indicators from {len(feeds) or 'the'} open feed{'' if len(feeds) == 1 else 's'} and {vulns.height:,} CISA KEV entries.",
            "Normalisation agent",
        ),
        agent(
            "Normalisation agent",
            "Maps data to OCSF",
            f"Wrote {net.height:,} Network Activity and {vulns.height:,} Vulnerability Finding records to the silver layer.",
            "Enrichment agent",
        ),
        agent(
            "Enrichment agent",
            "Adds geolocation and context",
            f"Geolocated {round(100 * located / max(net.height, 1))} percent of sources with DB-IP; {city} findings pinned to a city.",
            "Anomaly agent",
        ),
        agent(
            "Anomaly agent",
            "Statistical spike detection",
            baseline + (f": spikes in {', '.join(spikes[:4])}." if spikes else "."),
            "Behaviour agent",
        ),
        agent(
            "Behaviour agent",
            "Behavioural analytics",
            f"Found {multi:,} addresses on more than one attack list this refresh.",
            "Triage agent",
        ),
        agent(
            "Triage agent",
            "Scores and ranks risk",
            f"Scored {len(evs)} findings: {sev['critical']} critical, {sev['high']} high, {sev['medium']} medium.",
            "Case manager",
        ),
        agent(
            "Case manager",
            "Opens and tracks cases",
            f"Opened {tally['opened']}, advanced {tally['advanced']}, closed {tally['closed']}; {open_cases} cases open.",
            "Hunt agent",
        ),
        agent(
            "Hunt agent",
            "Hunts South African address space",
            f"Swept every feed for South African addresses: {za.height:,} listed, {za_multi:,} on more than one list.",
            "Response agent",
        ),
        agent(
            "Response agent",
            "Recommends containment",
            f"Issued {actions} response recommendations, critical cases first.",
            "Briefing agent",
        ),
        agent(
            "Briefing agent",
            "Writes the briefing",
            f"Built the priority queue of {len(events['headline'])} findings, most critical first, for the anchor and Martin.",
            None,
        ),
    ]
    out = {
        "generated_at": at,
        "data_mode": latest.get("data_mode"),
        "agents": agents,
        "cases": cases,
        "seq": seq,
        "counts": {"open": open_cases, **tally, **sev, "spikes": len(spikes), "rising": len(rising)},
    }
    path.write_text(json.dumps(out, separators=(",", ":"), default=str))
    return out
