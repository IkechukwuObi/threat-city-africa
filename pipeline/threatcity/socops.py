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
        pb = playbook(e) if e else None
        if pb:
            c["playbook"] = pb
        c["thread"] = thread(c, e)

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


# Playbooks: the steps an analyst follows for each kind of finding. Written for a team that owns
# the network; on this desk they show what the work would be, since it protects no network itself.
PLAYBOOKS = {
    "Web attack": (
        "PB-WEB-01 Web exploitation",
        [
            "Confirm the web firewall or edge blocks the listed addresses.",
            "Search web server logs for the same addresses over the last 24 hours.",
            "Patch internet facing applications and their plugins.",
            "Close the case after two refreshes off the lists.",
        ],
    ),
    "SSH brute force": (
        "PB-AUTH-01 Password guessing",
        [
            "Block the listed addresses at the firewall.",
            "Check sign in logs for any success from them.",
            "Enforce keys or multi factor sign in and turn off password logins.",
            "Reset any account that shows a hit.",
        ],
    ),
    "Login brute force": (
        "PB-AUTH-01 Password guessing",
        [
            "Block the listed addresses at the firewall.",
            "Check sign in logs for any success from them.",
            "Enforce multi factor sign in.",
            "Reset any account that shows a hit.",
        ],
    ),
    "Mail abuse": (
        "PB-MAIL-01 Mail abuse",
        [
            "Block the senders at the mail gateway.",
            "Search mail logs for messages that were delivered.",
            "Warn staff about the phishing themes in circulation.",
            "Report new senders to the blocklist maintainer.",
        ],
    ),
    "Scanning": (
        "PB-RECON-01 Scanning",
        [
            "List which services face the internet.",
            "Close ports that do not need to be open.",
            "Watch for exploitation attempts from the same ranges.",
        ],
    ),
    "Compromised host": (
        "PB-HOME-01 Compromised local hosts",
        [
            "Share the totals with the national CSIRT and ISP abuse desks, never single addresses.",
            "Advise router firmware updates and changed default passwords.",
            "Check the count again on the next refresh.",
        ],
    ),
    "Exploited vulnerability": (
        "PB-VULN-01 Known exploited vulnerability",
        [
            "Check the asset inventory for the product and version.",
            "Patch or apply the vendor's mitigation before CISA's due date.",
            "Hunt for signs of compromise on any exposed system.",
            "Record the exposure and close when patched.",
        ],
    ),
}
FP_KEEP = 100
TICKET = {
    "New": "Ticket opened",
    "Triaged": "Triaged",
    "Investigating": "Investigating",
    "Monitoring": "Monitoring",
    "Response recommended": "Escalated to L3",
    "Closed": "Closed",
}


def thread(c: dict, e: dict) -> list[dict]:
    """The case as its analysts worked it, oldest first: ticket updates, the triage read, the
    enrichment notes, the verification check and the containment call. Built only from the case
    history, the finding and its checks; nothing is added that the desk did not record."""
    from .roster import title

    hist = c.get("history", [])
    keep = hist if len(hist) <= 8 else hist[:3] + hist[-5:]
    rows: list[tuple[str, int, dict]] = []

    def add(at: str, order: int, agent: str, kind: str, text: str) -> None:
        if text:
            row = {"at": at, "agent": agent, "title": title(agent), "kind": kind, "text": text}
            rows.append((at, order, row))

    opened = c.get("opened_at") or (hist[0]["at"] if hist else "")
    triaged = next((h["at"] for h in hist if h.get("state") != "New"), opened)
    responded = next((h["at"] for h in hist if h.get("state") == "Response recommended"), None)
    for i, h in enumerate(keep):
        state = TICKET.get(h.get("state") or "", h.get("state") or "")
        note = f"Status: {state}. {h.get('note', '')}".strip()
        add(h["at"], i * 10, h.get("agent") or "Gcina", "ticket", note)
    a = e.get("analysis") or {}
    for s in a.get("signals") or []:
        if s.get("agent") and s["agent"] != "Khetha":
            add(triaged, 11, s["agent"], "note", s.get("finding", ""))
    place = c.get("place") or ""
    prec = e.get("precision")
    if prec and prec != "global":
        geo = f"Geo: {place}, at {prec} level from DB-IP. Not a victim location."
        add(triaged, 12, "Ndawo", "note", geo)
    ev = e.get("evidence")
    if ev:
        add(triaged, 13, "Khaya", "note", f"Evidence type: {ev}.")
    for f in (c.get("verdict") or {}).get("factors", [])[:2]:
        add(triaged, 14, "Khaya", "note", f if f.endswith(".") else f + ".")
    ch = e.get("checks") or {}
    if ch:
        srcs = ", ".join(ch.get("sources") or [])
        add(
            triaged,
            15,
            "Buza",
            "check",
            f"Verification {ch.get('verdict', 'pass')}: {ch.get('passed')} of {ch.get('total')} checks."
            + (f" Sources: {srcs}." if srcs else ""),
        )
    pb = c.get("playbook")
    if pb and responded:
        add(responded, 1000, "Lungisa", "action", f"Containment call, {pb['name']}: {pb['steps'][0]}")
    rows.sort(key=lambda r: (r[0], r[1]))
    return [r[2] for r in rows]


def playbook(e: dict) -> dict | None:
    key = "Compromised host" if e.get("kind") == "home" else e.get("category") or ""
    if key not in PLAYBOOKS:
        return None
    name, steps = PLAYBOOKS[key]
    return {"name": name, "steps": steps}


def false_positives(prev: list[dict], events: dict, cases: list[dict], now: datetime) -> dict:
    """The false positive tracker: what Buza held or capped, and cases closed as noise. Kept across
    refreshes (newest first, one entry per finding and reason a day)."""
    day = now.date().isoformat()
    new: list[dict] = []
    for h in events.get("held", []):
        new.append(
            {
                "at": now.isoformat(),
                "id": h["id"],
                "title": h.get("title"),
                "by": "Buza",
                "reason": "Held: failed " + ", ".join(h.get("failed", [])),
            }
        )
    for e in events.get("events", []):
        if e.get("single_source"):
            new.append(
                {
                    "at": now.isoformat(),
                    "id": e["id"],
                    "title": e.get("title"),
                    "by": "Buza",
                    "reason": "Single source, capped at high",
                }
            )
    for c in cases:
        if c["state"] == "Closed" and len(c.get("history", [])) <= 3:
            new.append(
                {
                    "at": c.get("updated_at") or now.isoformat(),
                    "id": c["id"],
                    "title": c.get("title"),
                    "by": "Gcina",
                    "reason": "Closed as noise: off the lists within two refreshes",
                }
            )
    seen = {(x["id"], x["reason"], x["at"][:10]) for x in prev}
    fresh = [
        x
        for x in new
        if (x["id"], x["reason"], day) not in seen and (x["id"], x["reason"], x["at"][:10]) not in seen
    ]
    items = (fresh + prev)[:FP_KEEP]
    checked = len(events.get("events", [])) + len(events.get("held", []))
    flagged = len(events.get("held", [])) + sum(1 for e in events.get("events", []) if e.get("single_source"))
    return {"items": items, "this_refresh": {"checked": checked, "held_or_capped": flagged}}
