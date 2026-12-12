"""Governance for the agent desk: how far each agent may go on its own, the verdict card behind
every case, and the approval lane for anything past a recommendation.

Autonomy levels, lowest to highest:
- observe: reads and reports, changes nothing.
- recommend: proposes an action; a person decides.
- act: may act on its own, but only inside this project (cases, the briefing). Any act that would
  touch a real network sits in the approval lane until an analyst approves it. Nothing in this
  project touches a real network, so the lane only ever waits.
"""

from __future__ import annotations

LEVELS = ["observe", "recommend", "act"]

AUTONOMY = {
    "Indaba": ("observe", "Reads public news and advisories."),
    "Vuna": ("observe", "Downloads open threat feeds."),
    "Tolk": ("observe", "Maps records to OCSF."),
    "Ndawo": ("observe", "Adds geolocation."),
    "Dumo": ("observe", "Flags spikes against a baseline."),
    "Lwazi": ("observe", "Measures behaviour across lists."),
    "Khetha": ("recommend", "Proposes a risk score and rank."),
    "Khaya": ("recommend", "Proposes where to widen the hunt."),
    "Lungisa": ("recommend", "Proposes containment; an analyst approves any block."),
    "Gcina": ("act", "Opens, moves and closes cases inside the desk."),
    "Buza": ("act", "Holds any finding it cannot prove from this refresh's records."),
    "Qiniso": ("act", "Strikes any line it cannot trace before it airs."),
    "Izwi": ("act", "Publishes the checked briefing."),
}

BASE_CONFIDENCE = {"high": 0.85, "medium": 0.65, "low": 0.45}


def autonomy(name: str) -> dict:
    level, scope = AUTONOMY.get(name, ("observe", ""))
    return {"level": level, "rank": LEVELS.index(level), "scope": scope}


def verdict(case: dict, event: dict | None) -> dict | None:
    """The card behind a case: the call, how sure the desk is and why, the evidence and the steps."""
    if not event:
        return None
    a = event.get("analysis") or {}
    beh = a.get("behaviour") or {}
    anomaly = a.get("anomaly") or {}
    label = a.get("confidence") or "medium"
    score = BASE_CONFIDENCE.get(label, 0.65)
    factors = [f"Analyst agents rate this {label} confidence"]
    sources = beh.get("sources") or 0
    multi = beh.get("multi_vector") or 0
    if sources:
        share = multi / sources
        factors.append(f"{round(100 * share)} percent of addresses sit on more than one attack list")
        score += 0.05 if share >= 0.5 else -0.05
    if anomaly.get("state") in ("spike", "rising"):
        factors.append(f"Dumo sees a {anomaly['state']} against {anomaly.get('points', 0)} refreshes")
        score += 0.05
    elif anomaly.get("points", 0) < 5:
        factors.append("Baseline still short, so trend calls are held back")
        score -= 0.05
    score = round(max(0.05, min(0.97, score)), 2)
    evidence = []
    if event.get("source_url", "").startswith("https://"):
        evidence.append({"label": event.get("source_name") or "Source feed", "url": event["source_url"]})
    findings = [{"agent": s["agent"], "text": s["finding"]} for s in a.get("signals", [])][:4]
    steps = [
        {"at": h["at"], "agent": h["agent"], "state": h["state"], "note": h["note"]} for h in case["history"]
    ]
    call = (
        f"{event.get('category', 'Threat')} activity confirmed on public feeds"
        if score >= 0.7
        else f"{event.get('category', 'Threat')} activity, needs more evidence"
    )
    return {
        "call": call,
        "confidence": score,
        "factors": factors,
        "evidence": evidence,
        "findings": findings,
        "steps": steps,
        "action": a.get("action"),
    }


def approvals(cases: list[dict], events: dict[str, dict], at: str) -> list[dict]:
    """Containment Lungisa proposed. Recommend is as far as it goes alone, so each waits for a person."""
    lane = []
    for c in cases:
        if c["state"] == "Closed":
            continue
        if not any(h["state"] == "Response recommended" for h in c["history"]):
            continue
        e = events.get(c["event_id"]) or {}
        action = (e.get("analysis") or {}).get("action")
        if not action:
            continue
        lane.append(
            {
                "case": c["id"],
                "title": c["title"],
                "severity": c["severity"],
                "agent": "Lungisa",
                "action": action,
                "needs": "act",
                "status": "Waiting for analyst approval",
                "since": next(h["at"] for h in c["history"] if h["state"] == "Response recommended"),
            }
        )
    return lane
