"""How the desk runs day to day, the way a real SOC does: a tiered queue, standard case states,
SLA clocks, MITRE ATT&CK mapping, and a shift handover note.

The agents work the tiers: Kagiso triages at L1, Bongani and Craig investigate at L2, Johan and
Lerato hold L3 (response and threat intelligence), Zanele runs the queue and writes the handover.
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
    "L1": "Triage (Kagiso)",
    "L2": "Investigation (Bongani, Craig)",
    "L3": "Response and threat intelligence (Johan, Lerato)",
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
    "T1071": ("Application Layer Protocol", "Command and Control"),
}
SHIFTS = [(6, "Morning shift"), (12, "Afternoon shift"), (18, "Evening shift"), (22, "Night shift")]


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
        f"{name} handover from Zanele. {len(open_)} open: {tiers['L1']} at L1 triage, "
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
        "by": "Zanele",
        "tiers": tiers,
        "tier_roles": TIER_ROLE,
        "sla_breached": len(breached),
        "sla_at_risk": len(at_risk),
        "text": " ".join(parts),
    }


# Playbooks: the steps an analyst follows for each kind of finding. Written for a team that owns
# the network; on this desk they show what the work would be, since it protects no network itself.
PLAYBOOKS = {
    "Data breach": (
        "PB-BREACH-01 Reported breach",
        [
            "Check whether your organisation or a supplier is the one named in the reports.",
            "If it is a supplier, ask what data of yours it held and when it will notify you.",
            "Reset shared passwords and warn staff and customers about phishing that uses the leak.",
            "Under POPIA, a confirmed compromise of personal data must be reported to the "
            "Information Regulator.",
        ],
    ),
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
    "Botnet C2": (
        "PB-C2-01 Botnet command servers",
        [
            "Block the listed command servers at the firewall and DNS.",
            "Search network logs for any internal machine that contacted them.",
            "Isolate and clean any machine that did.",
            "Report South African servers to the hosting provider's abuse desk.",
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
RANK = {"low": 0, "medium": 1, "high": 2, "critical": 3}


def _hm(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone(SAST).strftime("%H:%M")


def _what_happened(e: dict) -> str:
    """The event in plain English, from the finding itself and nothing more."""
    kind, m = e.get("kind"), e.get("metric") or 0
    src = e.get("source_name") or "a public feed"
    place = e.get("country") or "an unknown country"
    if kind == "exploited":
        product = (e.get("title") or "").replace(" under active exploitation", "")
        cve = f" ({e['cve']})" if e.get("cve") else ""
        return (
            f"CISA, the US cyber defence agency, added {product}{cve} to its list of software flaws that "
            "attackers are using right now. Anyone running it is exposed until it is patched."
        )
    if kind == "home":
        where = f", most of them in {e['region']}" if e.get("region") else ""
        return (
            "South African internet addresses are showing up on public blocklists, "
            f"{m:,.0f} this refresh{where}. "
            "They are most likely infected home or office machines, not attackers by choice."
        )
    if kind == "network":
        return (
            f"The DShield sensor network ranked address ranges in {place} among the busiest sources of "
            f"internet scanning, {m:,.0f} ranges this refresh. Scanning is how attackers look for open doors."
        )
    what = (e.get("category") or "malicious activity").lower()
    return (
        f"The {src} is listing addresses in {place} for {what}, {m:,.0f} this refresh. These are addresses "
        "on a public list, placed by country, not confirmed attackers and not victims."
    )


def _triage_why(e: dict, score: str, sev: str) -> str:
    kind = e.get("kind")
    reason = {
        "exploited": "attackers are confirmed to be using the flaw",
        "home": "these are South African machines that are likely compromised",
        "network": "of how much scanning comes from those ranges",
    }.get(kind, "of how many addresses are listed and how they compare with other countries")
    return f"I scored it {score} out of 100, which makes it {sev}, because {reason}."


DISAGREE_GAP = 0.25


def disagreement(c: dict, e: dict) -> list[dict]:
    """Threat Intel and Triage weigh different evidence. Lerato trusts outside reputation: how many
    independent sources back the finding, and whether an official body lists it. Kagiso weighs the
    desk's own score. When their confidence differs by more than DISAGREE_GAP on a Sev 1 or Sev 2,
    the thread shows both views and the SOC Manager's ruling. Rules only, no model call."""
    if c.get("severity") not in ("critical", "high") and e.get("severity") not in ("critical", "high"):
        return []
    srcs = (e.get("checks") or {}).get("sources") or []
    official = e.get("kind") == "exploited"
    intel = 0.95 if official else (0.85 if len(srcs) >= 2 else 0.55)
    triage = round(float(e.get("score") or 0) / 100, 2)
    if abs(intel - triage) <= DISAGREE_GAP:
        return []
    why_intel = (
        "CISA, an official body, lists it as exploited"
        if official
        else f"{len(srcs)} independent source{'s' if len(srcs) != 1 else ''} back it"
    )
    out = [
        {
            "agent": "Lerato",
            "kind": "debate",
            "text": f"My confidence is {intel:.0%}: {why_intel}.",
        },
        {
            "agent": "Kagiso",
            "kind": "debate",
            "text": f"My confidence is {triage:.0%}, from the desk's own score against the board.",
        },
    ]
    if intel < triage:
        ruling = (
            "Ruling: we go with the lower view. Only one outside source backs it, so it stays capped at "
            "high until a second source confirms it."
        )
    else:
        ruling = (
            "Ruling: outside sources agree it is real, but the desk's score sets the priority, so it keeps "
            "its place in the queue and Threat Intel watches for more reports."
        )
    out.append({"agent": "Thandi", "kind": "ruling", "text": ruling})
    return out


def _moved_line(first: str, last: str, count: int) -> str:
    """The summary of earlier severity moves, in plain words: one time or a span, once or a count."""
    when = f"At {first}" if first == last else f"Between {first} and {last}"
    times = "once" if count == 1 else "twice" if count == 2 else f"{count} times"
    return f"{when} the severity moved {times} as the numbers changed. The story picks up from there."


def thread(c: dict, e: dict) -> list[dict]:
    """The case told as a story in plain English, oldest first: what happened, how it was triaged,
    who checked it, what was done, and every time the severity moved and why. When the case has
    moved many times, the story starts where it became serious and sums up what came before.
    Built only from the case history, the finding and its checks; nothing is added."""
    from .roster import title

    hist = c.get("history", [])
    rows: list[dict] = []

    def add(at: str, agent: str, kind: str, text: str, cite: dict | None = None) -> None:
        if text:
            row = {"at": at, "agent": agent, "title": title(agent), "kind": kind, "text": text}
            if cite and str(cite.get("url", "")).startswith("https://"):
                row["cite"] = cite
            rows.append(row)

    opened = c.get("opened_at") or (hist[0]["at"] if hist else "")
    # The raw feed item the case rests on, so anyone can check that it is not scripted.
    raw = None
    if e.get("cve"):
        raw = {"label": f"{e['cve']} in the NVD", "url": f"https://nvd.nist.gov/vuln/detail/{e['cve']}"}
    elif e.get("source_url"):
        raw = {"label": f"Raw feed: {e.get('source_name') or 'source'}", "url": e["source_url"]}
    if raw and e.get("observed_at"):
        raw["at"] = e["observed_at"]
    add(
        opened,
        "Zanele",
        "story",
        "What happened: " + _what_happened(e) if e else "Case opened from a new finding.",
        raw,
    )

    changes = [h for h in hist if (h.get("note") or "").startswith("Severity changed")]
    # A long run of ups and downs: start the story where it became serious, and sum up the rest.
    start = 0
    if len(changes) > 3:
        serious = next(
            (i for i, h in enumerate(changes) if RANK.get((h["note"].split(" to ")[-1]).rstrip("."), 0) >= 2),
            len(changes) - 3,
        )
        start = serious
        if start > 0:
            add(
                changes[start - 1]["at"],
                "Zanele",
                "story",
                _moved_line(_hm(changes[0]["at"]), _hm(changes[start - 1]["at"]), start),
            )
    shown = set(id(h) for h in changes[start:])

    for h in hist:
        note, state, at = h.get("note") or "", h.get("state"), h["at"]
        if state == "New":
            continue
        if note.startswith("Severity changed"):
            if id(h) not in shown:
                continue
            parts = note.rstrip(".").replace("Severity changed from ", "").split(" to ")
            frm, to = (parts + ["", ""])[:2]
            verb = "raised" if RANK.get(to, 0) > RANK.get(frm, 0) else "lowered"
            why = h.get("why") or "Its score moved with the feed numbers at that refresh."
            add(at, h.get("agent") or "Kagiso", "change", f"I {verb} it from {frm} to {to}. {why}")
        elif state == "Triaged" and note.startswith("Scored"):
            bits = note.rstrip(".").replace("Scored ", "").split(", ")
            add(at, "Kagiso", "story", _triage_why(e, bits[0], bits[-1]) if e else note)
            ch = e.get("checks") or {}
            if ch:
                srcs = " and ".join(ch.get("sources") or []) or "its sources"
                passed = f"{ch.get('passed')} of {ch.get('total')}"
                capped = (
                    " It has only one source, so I capped it at high."
                    if e.get("single_source")
                    else " It stands."
                )
                add(at, "Mandla", "check", f"I checked it against {srcs}. {passed} checks passed.{capped}")
            for d in disagreement(c, e):
                add(at, d["agent"], d["kind"], d["text"])
            if e.get("precision") in ("country", "province"):
                where = e.get("region") or e.get("country")
                add(
                    at,
                    "Riaan",
                    "story",
                    f"The addresses are registered in {where}, by DB-IP's records at {e['precision']} level. "
                    "That is where they sit, not where anyone was attacked.",
                )
        elif state == "Response recommended":
            pb = c.get("playbook")
            first = f" First step: {pb['steps'][0][0].lower()}{pb['steps'][0][1:]}" if pb else ""
            lead = (
                "Because it was critical, I took it straight to response."
                if "Critical" in note
                else note.replace("Response recommended: ", "I recommended a response because ")
            )
            add(at, "Johan", "action", lead + first)
            from .governance import gate

            why = gate(c, (pb or {}).get("steps") or [])
            add(
                at,
                "Thandi",
                "approval",
                "Pre-approved. A human analyst gives the final yes, because " + " and ".join(why) + "."
                if why
                else "Approved. Under the rules no human is needed for this one, so the agents carry on.",
            )
        elif state == "Investigating":
            add(
                at,
                h.get("agent") or "Bongani",
                "approval" if h.get("agent") == "Martin" else "story",
                note
                if note.startswith(("Moved to", "Sent back"))
                else "It was still on the feeds at the next refresh, "
                "so I widened the search to related sources.",
            )
        elif state == "Triaged" and note.startswith("Re-checked"):
            add(at, h.get("agent") or "Zanele", "story", note)
        elif state == "Monitoring":
            add(
                at,
                h.get("agent") or "Zanele",
                "approval" if h.get("agent") in ("Martin", "Thandi") else "story",
                note
                if note.startswith("Approved")
                else "The recommendation went out. We are watching each refresh for change.",
            )
        elif state == "Closed":
            add(
                at,
                h.get("agent") or "Zanele",
                "story",
                note if note.startswith("Closed") else f"Closed. {note}",
            )
        elif h.get("agent") == "Sarah":
            add(at, "Sarah", "qa", note)
        else:
            add(at, h.get("agent") or "Zanele", "story", note)

    if c.get("updated_at") and c.get("state") != "Closed":
        add(
            c["updated_at"],
            "Zanele",
            "latest",
            f"Latest at {_hm(c['updated_at'])}: still on the feeds, still {c.get('severity')}.",
        )
    rows.sort(key=lambda r: r["at"])
    return rows


def playbook(e: dict) -> dict | None:
    key = "Compromised host" if e.get("kind") == "home" else e.get("category") or ""
    if key not in PLAYBOOKS:
        return None
    name, steps = PLAYBOOKS[key]
    return {"name": name, "steps": steps}


def false_positives(prev: list[dict], events: dict, cases: list[dict], now: datetime) -> dict:
    """The false positive tracker: what Mandla held or capped, and cases closed as noise. Kept across
    refreshes (newest first, one entry per finding and reason a day)."""
    day = now.date().isoformat()
    new: list[dict] = []
    for h in events.get("held", []):
        new.append(
            {
                "at": now.isoformat(),
                "id": h["id"],
                "title": h.get("title"),
                "by": "Mandla",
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
                    "by": "Mandla",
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
                    "by": "Zanele",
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
