"""The SOC desk: every refresh, a chain of agents does the work a security operations centre does,
logs what it did, and hands off to the next agent. Cases persist between refreshes in soc.json and
move through states as the evidence changes.

Lerato (news and advisories) > Sipho (ingestion) > Pieter (normalisation) > Riaan
(enrichment) > Craig (anomaly) > Michelle (behaviour) > Kagiso (triage) > Zanele (cases) >
Bongani (hunt) > Johan (response) > Thandi (briefing). Call signs and roles are in roster.py.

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
    "New": "Zanele",
    "Triaged": "Kagiso",
    "Investigating": "Bongani",
    "Response recommended": "Johan",
    "Monitoring": "Zanele",
    "Closed": "Zanele",
}
NEXT = {
    "New": ("Kagiso", "Score and rank the finding."),
    "Triaged": (
        "Bongani",
        "Investigate only when new evidence arrives: a severity or score rise, a growing count, "
        "a spike, or a second source that touches South Africa.",
    ),
    "Investigating": (
        "Johan",
        "Recommend a response only when it is high or critical, has more than one source, and the "
        "evidence holds (a spike, addresses on several lists, or exploitation confirmed by CISA).",
    ),
    "Response recommended": (
        "Thandi",
        "The SOC Manager pre-approves; a human gives the final yes on Sev 1 and Sev 2 before it moves on.",
    ),
    "Monitoring": (
        "Zanele",
        "Close once it is off every feed for two refreshes; a human can also close it with a reason.",
    ),
    "Closed": (None, "No further action."),
}

# Version of the rules a case was last checked under. Cases moved by the old refresh counter are
# re-checked once under these rules, and the note says so.
RULES = "evidence-1"
HUMAN = "Martin"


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
    c["owner"] = OWNER.get(c["state"], "Zanele")
    c["next_agent"] = nxt_agent
    c["next_step"] = nxt
    c["stage"] = STAGES.index(c["state"]) if c["state"] in STAGES else 0
    c["handoffs"] = sum(1 for a, b in zip(agents, agents[1:], strict=False) if a != b)
    return c


def evidence(c: dict, e: dict) -> list[str]:
    """New evidence this refresh, in plain words. Persistence alone is not evidence."""
    rank = ["low", "medium", "high", "critical"]
    out = []
    was = c.get("severity")
    if was in rank and e.get("severity") in rank and rank.index(e["severity"]) > rank.index(was):
        out.append(f"severity rose from {was} to {e['severity']}")
    s0, s1 = c.get("score"), round(float(e.get("score") or 0))
    if isinstance(s0, (int, float)) and s1 - s0 >= 10:
        out.append(f"its score rose from {s0} to {s1}")
    m0, m1 = c.get("metric"), e.get("metric")
    if e.get("kind") == "breach":
        if isinstance(m0, (int, float)) and isinstance(m1, (int, float)) and m1 > m0:
            out.append(f"{m1:.0f} outlets now report it, up from {m0:.0f}")
    elif isinstance(m0, (int, float)) and isinstance(m1, (int, float)) and m0 > 0 and m1 >= 1.25 * m0:
        out.append(f"the count grew from {m0:,.0f} to {m1:,.0f}")
    a = e.get("analysis") or {}
    if (a.get("anomaly") or {}).get("state") in ("spike", "rising"):
        out.append(f"Craig sees a {(a.get('anomaly') or {})['state']} against the baseline")
    return out


def _corroborated(e: dict) -> list[str]:
    """Why the finding stands on more than one leg, or an empty list."""
    a = e.get("analysis") or {}
    beh = a.get("behaviour") or {}
    out = []
    if e.get("kind") == "exploited":
        out.append("CISA lists it as exploited in the wild")
    if e.get("kind") == "breach" and ((e.get("metric") or 0) >= 2 or e.get("evidence") == "Official notice"):
        out.append(
            f"{e.get('metric')} outlets report it"
            if e.get("evidence") != "Official notice"
            else "an official notice confirms it"
        )
    if (beh.get("sources") or 0) and (beh.get("multi_vector") or 0) / beh["sources"] >= 0.5:
        out.append("most of its addresses sit on more than one attack list")
    if (a.get("anomaly") or {}).get("state") in ("spike", "rising"):
        out.append("it is a spike against the baseline")
    return out


def _touches_za(e: dict) -> bool:
    return e.get("country") in ("South Africa", "ZA") or bool(e.get("region"))


def _step(c: dict, state: str, agent: str, note: str, at: str, why: list[str] | None = None) -> None:
    c["state"] = state
    entry = {"at": at, "state": state, "agent": agent, "note": note}
    if why:
        entry["evidence"] = why
    c["history"].append(entry)


def advance(c: dict, e: dict, at: str, decision: dict | None) -> bool:
    """Move a case one state, only on evidence or a decision. Returns True when it moved."""
    from .governance import gate

    state = c["state"]
    new = evidence(c, e)
    if state == "Triaged":
        reasons = new + (
            ["a second source confirms it and it touches South Africa"]
            if not e.get("single_source") and _touches_za(e)
            else []
        )
        if reasons:
            _step(c, "Investigating", "Bongani", f"Moved to investigating: {'; '.join(reasons)}.", at, reasons)
            return True
    elif state == "Investigating":
        legs = _corroborated(e)
        if e.get("severity") in ("critical", "high") and not e.get("single_source") and legs:
            _step(
                c,
                "Response recommended",
                "Johan",
                f"Response recommended: it is {e['severity']}, has more than one source, and {'; '.join(legs)}.",
                at,
                legs,
            )
            return True
        if decision and decision["decision"] == "close":
            return _human_close(c, decision, at)
    elif state == "Response recommended":
        steps = (c.get("playbook") or {}).get("steps") or []
        why = gate(c, steps)
        appr = c.setdefault("approval", {})
        if not why:
            appr.update(needs="agents", status="approved", by="Thandi", at=at)
            _step(
                c,
                "Monitoring",
                "Thandi",
                "Approved by the SOC Manager: no human gate applies at this severity. Watching for change.",
                at,
            )
            return True
        appr.update(
            needs="human", why=why, status=appr.get("status") or "waiting", since=appr.get("since") or at
        )
        if decision:
            d, note = decision["decision"], (decision.get("note") or "").strip()
            appr.update(by=HUMAN, at=decision["at"], note=note)
            if d == "approve":
                appr["status"] = "approved"
                _step(
                    c,
                    "Monitoring",
                    HUMAN,
                    "Approved by the human analyst"
                    + (f": {note}" if note else ".")
                    + " Watching for change.",
                    at,
                )
                return True
            if d == "send_back":
                appr["status"] = "sent back"
                _step(
                    c,
                    "Investigating",
                    HUMAN,
                    "Sent back by the human analyst"
                    + (f": {note}" if note else ".")
                    + " More evidence needed.",
                    at,
                )
                return True
            if d == "close":
                return _human_close(c, decision, at)
    elif state == "Monitoring" and decision and decision["decision"] == "close":
        return _human_close(c, decision, at)
    return False


def _human_close(c: dict, decision: dict, at: str) -> bool:
    note = (decision.get("note") or "").strip() or "no reason given"
    c["close_reason"] = f"Closed by the human analyst: {note}"
    _step(c, "Closed", HUMAN, c["close_reason"] + ".", at)
    return True


def recheck(c: dict, e: dict, at: str) -> None:
    """One pass for cases moved by the old refresh counter: keep the state only if the evidence holds."""
    if c.get("rules") == RULES:
        return
    c["rules"] = RULES
    st = c.get("state")
    if st not in ("Investigating", "Response recommended", "Monitoring"):
        return
    legs = _corroborated(e)
    holds = (
        bool(legs) or (not e.get("single_source") and _touches_za(e))
        if st == "Investigating"
        else e.get("severity") in ("critical", "high") and not e.get("single_source") and bool(legs)
    )
    if not holds:
        _step(
            c,
            "Triaged",
            "Zanele",
            f"Re-checked under the evidence rules: it reached {st.lower()} because it stayed on the feeds, "
            "not because new evidence came in. Back to triaged until it does.",
            at,
        )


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


def update_cases(
    prev: dict, events: list[dict], now: datetime, decisions: dict[str, dict] | None = None
) -> tuple[list[dict], dict, dict]:
    """Open, advance and close cases on evidence and decisions. Returns (cases, seq, tally).

    decisions maps a case id to the newest human decision on it that has not been applied yet."""
    decisions = decisions or {}
    at = now.isoformat()
    seq = {k: v for k, v in prev.get("seq", {}).items() if k >= (now - timedelta(days=2)).strftime("%Y%m%d")}
    cases = {c["event_id"]: c for c in prev.get("cases", [])}
    live = {e["id"]: e for e in events}
    tally = {"opened": 0, "advanced": 0, "closed": 0}

    for eid, e in live.items():
        c = cases.get(eid)
        # QA: Sarah re-checks closed Sev 1 and Sev 2 cases. One that closed within a day and whose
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
                    "agent": "Sarah",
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
                "rules": RULES,
                "history": [
                    {
                        "at": at,
                        "state": "New",
                        "agent": "Zanele",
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
                    "agent": "Kagiso",
                    "note": f"Scored {e['score']:.0f}, {e['severity']}.",
                }
            )
            if e["severity"] == "critical":
                c["state"] = "Response recommended"
                c["history"].append(
                    {
                        "at": at,
                        "state": "Response recommended",
                        "agent": "Johan",
                        "note": "Critical on arrival, so escalated straight to response.",
                    }
                )
        else:
            c["missed"] = 0
            recheck(c, e, at)
            d = decisions.get(c["id"])
            if d and d.get("at") and d["at"] <= (c.get("decided_at") or ""):
                d = None
            if d:
                c["decided_at"] = d["at"]
            if advance(c, e, at, d):
                tally["advanced"] += 1
            if c["severity"] != e["severity"]:
                c["history"].append(
                    {
                        "at": at,
                        "state": c["state"],
                        "agent": "Kagiso",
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
                    "agent": "Zanele",
                    "note": "Closed: off every feed for two refreshes in a row. It reopens as a new case if it returns.",
                }
            )
            c["close_reason"] = "Off every feed for two refreshes in a row"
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


def load_decisions() -> dict[str, dict]:
    """Newest human decision per case from the private case_decisions table, or {} without secrets."""
    import os

    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    if not (url and key):
        return {}
    from .warehouse import Rest

    try:
        rows = Rest(url, key)._go(
            "GET",
            "case_decisions",
            params={"select": "case_id,decision,note,decided_at", "order": "decided_at.desc", "limit": "200"},
        )
    except Exception as exc:  # noqa: BLE001 - decisions are optional; the cases still update
        print(f"soc: decisions skipped ({type(exc).__name__})")
        return {}
    out: dict[str, dict] = {}
    for r in rows:
        out.setdefault(
            r["case_id"], {"decision": r["decision"], "note": r.get("note"), "at": r["decided_at"]}
        )
    return out


def build(
    path: Path,
    events: dict,
    net: pl.DataFrame,
    vulns: pl.DataFrame,
    history: dict,
    latest: dict,
    now: datetime,
    news: list[dict] | None = None,
    decisions: dict[str, dict] | None = None,
) -> dict:
    prev = _load(path)
    news = news or []
    za_news = sum(1 for n in news if n.get("sa"))
    outlets = len({n.get("outlet") for n in news})
    evs = events["events"]
    cases, seq, tally = update_cases(prev, evs, now, decisions)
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
            "Lerato",
            "Scouts the news and advisories, South Africa first",
            (
                f"Read {len(news)} recent cyber stories and advisories from {outlets} public outlet"
                f"{'' if outlets == 1 else 's'}; {za_news} concern South Africa."
                if news
                else "No public news feed answered this refresh."
            ),
            "Sipho",
        ),
        agent(
            "Sipho",
            "Collects threat intelligence",
            f"Pulled {net.height:,} indicators from {len(feeds) or 'the'} open feed{'' if len(feeds) == 1 else 's'} and {vulns.height:,} CISA KEV entries.",
            "Pieter",
        ),
        agent(
            "Pieter",
            "Maps data to OCSF",
            f"Wrote {net.height:,} Network Activity and {vulns.height:,} Vulnerability Finding records to the silver layer.",
            "Riaan",
        ),
        agent(
            "Riaan",
            "Adds geolocation and context",
            f"Geolocated {round(100 * located / max(net.height, 1))} percent of sources with DB-IP; {city} home findings pinned to a province; foreign findings stay at country level.",
            "Craig",
        ),
        agent(
            "Craig",
            "Statistical spike detection",
            baseline + (f": spikes in {', '.join(spikes[:4])}." if spikes else "."),
            "Michelle",
        ),
        agent(
            "Michelle",
            "Behavioural analytics",
            f"Found {multi:,} addresses on more than one attack list this refresh.",
            "Kagiso",
        ),
        agent(
            "Kagiso",
            "Scores and ranks risk",
            f"Scored {len(evs)} findings: {sev['critical']} critical, {sev['high']} high, {sev['medium']} medium.",
            "Zanele",
        ),
        agent(
            "Zanele",
            "Opens and tracks cases",
            f"Opened {tally['opened']}, advanced {tally['advanced']}, closed {tally['closed']}; {open_cases} cases open.",
            "Bongani",
        ),
        agent(
            "Bongani",
            "Hunts South African address space",
            f"Swept every feed for South African addresses: {za.height:,} listed, {za_multi:,} on more than one list.",
            "Johan",
        ),
        agent(
            "Johan",
            "Recommends containment",
            f"Issued {actions} response recommendations, critical cases first.",
            "Thandi",
        ),
        agent(
            "Thandi",
            "Writes the briefing",
            f"Built the priority queue of {len(events['headline'])} findings, most critical first, for Thandi and the desk.",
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
            "Mandla",
            "Challenges every finding before it publishes",
            f"Checked {len(evs) + len(held)} findings against a nine point checklist: "
            f"{len(evs) - capped} passed, {capped} capped at high on a single source, {len(held)} held back.",
            None,
        )
    )
    agents.append(
        agent(
            "Sarah",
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
