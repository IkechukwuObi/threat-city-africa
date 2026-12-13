"""The SOC desk: every refresh, a chain of agents does the work a security operations centre does,
logs what it did, and hands off to the next agent. Cases persist between refreshes in soc.json and
move through states as the evidence changes.

Indaba (news and advisories) > Vuna (ingestion) > Tolk (normalisation) > Ndawo
(enrichment) > Dumo (anomaly) > Lwazi (behaviour) > Khetha (triage) > Gcina (cases) >
Khaya (hunt) > Lungisa (response) > Izwi (briefing). Call signs and roles are in roster.py.

All of it is deterministic: rules, statistics and the analyst agents in analyst.py. The log says
exactly what each agent did with this refresh's data.
"""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path

import polars as pl

from . import governance, socops
from .analyst import _types, robust_z
from .roster import RENAMED

STATES = ["New", "Triaged", "Investigating", "Response recommended", "Monitoring"]
STAGES = [*STATES, "Closed"]

# Who is accountable for a case in each state, and what happens next.
OWNER = {
    "New": "Gcina",
    "Triaged": "Khetha",
    "Investigating": "Khaya",
    "Response recommended": "Lungisa",
    "Monitoring": "Gcina",
    "Closed": "Gcina",
}
NEXT = {
    "New": ("Khetha", "Score and rank the finding."),
    "Triaged": ("Khaya", "Widen the hunt to related sources if it is still on the feeds next refresh."),
    "Investigating": (
        "Lungisa",
        "Issue a containment recommendation if it is still on the feeds next refresh.",
    ),
    "Response recommended": ("Gcina", "Move to monitoring and watch for change."),
    "Monitoring": (
        "Gcina",
        "Close after two refreshes off the feeds; reopen as a new case if it returns.",
    ),
    "Closed": (None, "No further action."),
}


def _why(c: dict, e: dict, now: datetime) -> str:
    """Plain words for why a finding's severity moved, from what the desk measured."""
    up = ["low", "medium", "high", "critical"].index(e["severity"]) > (
        ["low", "medium", "high", "critical"].index(c["severity"])
        if c["severity"] in ("low", "medium", "high", "critical")
        else 1
    )
    was, now_s = c.get("score"), round(float(e.get("score") or 0))
    score = (
        f"Its score went from {was} to {now_s} out of 100. "
        if was is not None
        else f"Its score is now {now_s} out of 100. "
    )
    if e.get("kind") == "exploited":
        try:
            age = (now.date() - datetime.fromisoformat(e["observed_at"]).date()).days
        except (KeyError, ValueError):
            age = None
        if up:
            return score + "It moved up against the other findings on the board this refresh."
        when = f"{age} days ago" if age and age > 1 else "recently"
        return score + f"CISA listed it {when} and no newer reports came in, so it eases with age."
    m0, m1 = c.get("metric"), e.get("metric")
    if isinstance(m0, (int, float)) and isinstance(m1, (int, float)) and m0 != m1:
        return score + f"The count of listed addresses went from {m0:,.0f} to {m1:,.0f}."
    return score + (
        "It ranks higher against the other findings this refresh." if up else "Other findings now outrank it."
    )


def accountable(c: dict) -> dict:
    """Add the owning agent, the next step, how far along the case is, and the hand-off count."""
    nxt_agent, nxt = NEXT.get(c["state"], (None, ""))
    agents = [h["agent"] for h in c["history"]]
    c["owner"] = OWNER.get(c["state"], "Gcina")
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
            data = json.loads(path.read_text())
        except json.JSONDecodeError:
            data = None
        if data:
            # Cases saved before the agents got call signs keep reading the same.
            for c in data.get("cases", []):
                for h in c.get("history", []):
                    h["agent"] = RENAMED.get(h.get("agent"), h.get("agent"))
            return data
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
        # QA: Qiniso re-checks closed Sev 1 and Sev 2 cases. One that closed within a day and whose
        # finding is back on the feeds was closed too early, so QA reopens it rather than starting
        # a new case. A sample of half the cases, chosen by case number, stands for a random draw.
        if (
            c is not None
            and c["state"] == "Closed"
            and e["severity"] in ("critical", "high")
            and c["id"][-3:].isdigit()
            and int(c["id"][-3:]) % 2 == 0
            and now - datetime.fromisoformat(c.get("updated_at") or c["opened_at"]) <= timedelta(days=1)
        ):
            c["state"] = "Investigating"
            c["missed"] = 0
            c["history"].append(
                {
                    "at": at,
                    "state": "Investigating",
                    "agent": "Qiniso",
                    "note": "Reopened by QA: the finding came back on the feeds within a day of closing, "
                    "so the close was early. Back to Tier 2 to hunt.",
                }
            )
            tally["reopened"] = tally.get("reopened", 0) + 1
        if c is None or c["state"] == "Closed":
            c = {
                "id": _case_id(seq, now),
                "event_id": eid,
                "title": e["title"],
                "severity": e["severity"],
                "place": e.get("region") or e.get("country") or "Global",
                "opened_at": at,
                "missed": 0,
                "history": [
                    {
                        "at": at,
                        "state": "New",
                        "agent": "Gcina",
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
                    "agent": "Khetha",
                    "note": f"Scored {e['score']:.0f}, {e['severity']}.",
                }
            )
            if e["severity"] == "critical":
                c["state"] = "Response recommended"
                c["history"].append(
                    {
                        "at": at,
                        "state": "Response recommended",
                        "agent": "Lungisa",
                        "note": "Critical, so escalated straight to response.",
                    }
                )
        else:
            c["missed"] = 0
            i = STATES.index(c["state"]) if c["state"] in STATES else 1
            if i < len(STATES) - 1:
                nxt = STATES[i + 1]
                agent = {
                    "Investigating": "Khaya",
                    "Response recommended": "Lungisa",
                    "Monitoring": "Gcina",
                }[nxt]
                note = {
                    "Investigating": "Still on the feeds; widened the hunt to related sources.",
                    "Response recommended": "Recommended action issued.",
                    "Monitoring": "Recommendation sent to the approval lane; watching for change.",
                }[nxt]
                c["state"] = nxt
                c["history"].append({"at": at, "state": nxt, "agent": agent, "note": note})
                tally["advanced"] += 1
            if c["severity"] != e["severity"]:
                c["history"].append(
                    {
                        "at": at,
                        "state": c["state"],
                        "agent": "Khetha",
                        "note": f"Severity changed from {c['severity']} to {e['severity']}.",
                        "why": _why(c, e, now),
                    }
                )
                c["severity"] = e["severity"]
        c["title"] = e["title"]
        # Never finer than the data allows: province for South Africa, country elsewhere.
        c["place"] = e.get("region") or e.get("country") or "Global"
        c["updated_at"] = at
        # Kept so the next severity change can say what moved.
        c["score"] = round(float(e.get("score") or 0))
        c["metric"] = e.get("metric")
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
                    "agent": "Gcina",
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
    news: list[dict] | None = None,
) -> dict:
    prev = _load(path)
    news = news or []
    za_news = sum(1 for n in news if n.get("sa"))
    outlets = len({n.get("outlet") for n in news})
    evs = events["events"]
    cases, seq, tally = update_cases(prev, evs, now)
    at = now.isoformat()

    feeds = (
        sorted(set(net.get_column("metadata_feed").drop_nulls().to_list()))
        if "metadata_feed" in net.columns
        else []
    )
    located = net.filter(pl.col("src_country") != "ZZ").height
    city = sum(1 for e in evs if e.get("precision") == "province")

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
            "autonomy": governance.autonomy(name),
        }

    baseline = (
        f"{len(spikes)} spikes and {len(rising)} rising trends across {scored} countries with a baseline"
        if scored
        else "Baselines still building; no spike calls yet"
    )
    agents = [
        agent(
            "Indaba",
            "Scouts the news and advisories, South Africa first",
            (
                f"Read {len(news)} recent cyber stories and advisories from {outlets} public outlet"
                f"{'' if outlets == 1 else 's'}; {za_news} concern South Africa."
                if news
                else "No public news feed answered this refresh."
            ),
            "Vuna",
        ),
        agent(
            "Vuna",
            "Collects threat intelligence",
            f"Pulled {net.height:,} indicators from {len(feeds) or 'the'} open feed{'' if len(feeds) == 1 else 's'} and {vulns.height:,} CISA KEV entries.",
            "Tolk",
        ),
        agent(
            "Tolk",
            "Maps data to OCSF",
            f"Wrote {net.height:,} Network Activity and {vulns.height:,} Vulnerability Finding records to the silver layer.",
            "Ndawo",
        ),
        agent(
            "Ndawo",
            "Adds geolocation and context",
            f"Geolocated {round(100 * located / max(net.height, 1))} percent of sources with DB-IP; {city} home findings pinned to a province; foreign findings stay at country level.",
            "Dumo",
        ),
        agent(
            "Dumo",
            "Statistical spike detection",
            baseline + (f": spikes in {', '.join(spikes[:4])}." if spikes else "."),
            "Lwazi",
        ),
        agent(
            "Lwazi",
            "Behavioural analytics",
            f"Found {multi:,} addresses on more than one attack list this refresh.",
            "Khetha",
        ),
        agent(
            "Khetha",
            "Scores and ranks risk",
            f"Scored {len(evs)} findings: {sev['critical']} critical, {sev['high']} high, {sev['medium']} medium.",
            "Gcina",
        ),
        agent(
            "Gcina",
            "Opens and tracks cases",
            f"Opened {tally['opened']}, advanced {tally['advanced']}, closed {tally['closed']}; {open_cases} cases open.",
            "Khaya",
        ),
        agent(
            "Khaya",
            "Hunts South African address space",
            f"Swept every feed for South African addresses: {za.height:,} listed, {za_multi:,} on more than one list.",
            "Lungisa",
        ),
        agent(
            "Lungisa",
            "Recommends containment",
            f"Issued {actions} response recommendations, critical cases first.",
            "Izwi",
        ),
        agent(
            "Izwi",
            "Writes the briefing",
            f"Built the priority queue of {len(events['headline'])} findings, most critical first, for Izwi and the desk.",
            None,
        ),
    ]
    by_id = {e["id"]: e for e in evs}
    for c in cases:
        v = governance.verdict(c, by_id.get(c["event_id"]))
        if v:
            c["verdict"] = v
    lane = governance.approvals(cases, by_id, at)
    held = events.get("held") or []
    capped = sum(1 for e in evs if e.get("single_source"))
    agents.append(
        agent(
            "Buza",
            "Challenges every finding before it publishes",
            f"Checked {len(evs) + len(held)} findings against a nine point checklist: "
            f"{len(evs) - capped} passed, {capped} capped at high on a single source, {len(held)} held back.",
            None,
        )
    )
    agents.append(
        agent(
            "Qiniso",
            "Verifies every line against the fetched sources before it is spoken",
            "Checks every briefing line against this refresh's fetched records before it airs.",
            None,
        )
    )
    handover = socops.apply(cases, evs, now)
    fps = socops.false_positives((prev or {}).get("false_positives", {}).get("items", []), events, cases, now)
    out = {
        "generated_at": at,
        "handover": handover,
        "false_positives": fps,
        "data_mode": latest.get("data_mode"),
        "agents": agents,
        "approvals": lane,
        "share": governance.share(cases, lane),
        "levels": governance.LEVELS,
        "cases": cases,
        "seq": seq,
        "counts": {"open": open_cases, **tally, **sev, "spikes": len(spikes), "rising": len(rising)},
    }
    path.write_text(json.dumps(out, separators=(",", ":"), default=str))
    return out
