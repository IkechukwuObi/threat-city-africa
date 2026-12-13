"""How the desk runs day to day, the way a real SOC does: a tiered queue, standard case states,
SLA clocks, MITRE ATT&CK mapping, and a shift handover note.

The agents work the tiers: Khetha triages at L1, Khaya and Dumo investigate at L2, Lungisa and
Indaba hold L3 (response and threat intelligence), Gcina runs the queue and writes the handover.
Everything here is derived from the case history the desk already keeps; nothing is invented.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

SAST = ZoneInfo("Africa/Johannesburg")

# The desk's own states, as the standard queue states an analyst would recognise.
QUEUE_STATE = {
    "New": "New",
    "Triaged": "Triaged",
    "Investigating": "Investigating",
    "Monitoring": "Investigating",
    "Response recommended": "Escalated",
    "Closed": "Closed",
}
TIER = {"New": "L1", "Triaged": "L1", "Investigating": "L2", "Monitoring": "L2", "Response recommended": "L3"}
TIER_ROLE = {
    "L1": "Triage (Khetha)",
    "L2": "Investigation (Khaya, Dumo)",
    "L3": "Response and threat intelligence (Lungisa, Indaba)",
}
# Time to triage, then time to a response decision, by severity.
SLA = {
    "critical": (timedelta(minutes=15), timedelta(hours=1)),
    "high": (timedelta(minutes=30), timedelta(hours=4)),
    "medium": (timedelta(hours=4), timedelta(hours=24)),
}
MITRE = {
    "T1190": ("Exploit Public-Facing Application", "Initial Access"),
    "T1110": ("Brute Force", "Credential Access"),
    "T1595": ("Active Scanning", "Reconnaissance"),
    "T1584": ("Compromise Infrastructure", "Resource Development"),
    "T1566": ("Phishing", "Initial Access"),
}
SHIFTS = [(6, "Day shift"), (14, "Evening shift"), (22, "Night shift")]


def _first(c: dict, states: tuple[str, ...]) -> datetime | None:
    for h in c.get("history", []):
        if h.get("state") in states:
            return datetime.fromisoformat(h["at"])
    return None


def sla(c: dict, now: datetime) -> dict:
    triage, respond = SLA.get(c.get("severity") or "medium", SLA["medium"])
    opened = datetime.fromisoformat(c["opened_at"])
    triaged = _first(c, ("Triaged", "Investigating", "Response recommended", "Monitoring", "Closed"))
    responded = _first(c, ("Response recommended", "Monitoring", "Closed"))
    if triaged is None:
        clock, due, met_at = "Time to triage", opened + triage, None
    elif responded is None:
        clock, due, met_at = "Time to respond", opened + respond, None
    else:
        clock, due, met_at = "Response decided", opened + respond, responded
    if met_at is not None:
        state = "met" if met_at <= due else "met late"
    else:
        left = (due - now).total_seconds()
        state = (
            "breached"
            if left < 0
            else "at risk"
            if left < 0.25 * (due - opened).total_seconds()
            else "on track"
        )
    return {"clock": clock, "due": due.isoformat(), "state": state}


def shift(now: datetime) -> tuple[str, datetime]:
    local = now.astimezone(SAST)
    name, start = SHIFTS[-1][1], local.replace(hour=22, minute=0, second=0, microsecond=0)
    for hour, label in SHIFTS:
        if local.hour >= hour:
            name, start = label, local.replace(hour=hour, minute=0, second=0, microsecond=0)
    if local.hour < 6:
        start = (local - timedelta(days=1)).replace(hour=22, minute=0, second=0, microsecond=0)
    return name, start


def apply(cases: list[dict], events: list[dict], now: datetime) -> dict:
    """Add tier, queue state, SLA and MITRE to every case, and write the shift handover."""
    by_id = {e["id"]: e for e in events}
    for c in cases:
        c["queue_state"] = QUEUE_STATE.get(c["state"], c["state"])
        c["tier"] = TIER.get(c["state"]) if c["state"] != "Closed" else None
        e = by_id.get(c.get("event_id") or "") or {}
        t = e.get("technique") or ""
        if t in MITRE:
            name, tactic = MITRE[t]
            c["mitre"] = {
                "id": t,
                "technique": name,
                "tactic": tactic,
                "url": f"https://attack.mitre.org/techniques/{t}/",
            }
        c["sla"] = sla(c, now) if c["state"] != "Closed" else None

    open_ = [c for c in cases if c["state"] != "Closed"]
    tiers = {t: sum(1 for c in open_ if c.get("tier") == t) for t in ("L1", "L2", "L3")}
    breached = [c for c in open_ if (c.get("sla") or {}).get("state") == "breached"]
    at_risk = [c for c in open_ if (c.get("sla") or {}).get("state") == "at risk"]
    name, start = shift(now)
    since = [c for c in cases if datetime.fromisoformat(c["opened_at"]) >= start]
    closed = [
        c
        for c in cases
        if c["state"] == "Closed" and datetime.fromisoformat(c.get("updated_at") or c["opened_at"]) >= start
    ]
    top = sorted(open_, key=lambda c: ({"critical": 0, "high": 1}.get(c["severity"], 2), c["opened_at"]))[:3]
    parts = [
        f"{name} handover from Gcina. {len(open_)} open: {tiers['L1']} at L1 triage, "
        f"{tiers['L2']} at L2 investigation, {tiers['L3']} at L3 response.",
        f"This shift: {len(since)} opened, {len(closed)} closed.",
    ]
    if breached:
        parts.append(f"{len(breached)} past their SLA: " + ", ".join(c["id"] for c in breached[:3]) + ".")
    if at_risk:
        parts.append(f"{len(at_risk)} close to their SLA.")
    if top:
        parts.append("Watch first: " + "; ".join(f"{c['id']}, {c['title']}" for c in top) + ".")
    return {
        "shift": name,
        "started": start.isoformat(),
        "at": now.isoformat(),
        "by": "Gcina",
        "tiers": tiers,
        "tier_roles": TIER_ROLE,
        "sla_breached": len(breached),
        "sla_at_risk": len(at_risk),
        "text": " ".join(parts),
    }
