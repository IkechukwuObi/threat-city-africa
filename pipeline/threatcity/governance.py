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
    "Lerato": ("observe", "Reads public news and advisories."),
    "Sipho": ("observe", "Downloads open threat feeds."),
    "Pieter": ("observe", "Maps records to OCSF."),
    "Riaan": ("observe", "Adds geolocation."),
    "Craig": ("observe", "Flags spikes against a baseline."),
    "Michelle": ("observe", "Measures behaviour across lists."),
    "Kagiso": ("recommend", "Proposes a risk score and rank."),
    "Bongani": ("recommend", "Proposes where to widen the hunt."),
    "Johan": (
        "recommend",
        "Proposes containment; the SOC Manager pre-approves and a human signs off the gated ones.",
    ),
    "Zanele": ("act", "Opens, moves and closes cases inside the desk."),
    "Mandla": ("act", "Holds any finding it cannot prove from this refresh's records."),
    "Sarah": ("act", "Strikes any line it cannot trace before it airs."),
    "Thandi": ("act", "SOC Manager: pre-approves containment and rules when agents disagree."),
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
        factors.append(f"Craig sees a {anomaly['state']} against {anomaly.get('points', 0)} refreshes")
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


# Human in the loop. The agents do the work; a human analyst gives the final yes on these, and
# the SOC Manager agent (Thandi) pre-approves everything first. Anything not listed, agents handle alone.
# The human yes is real: the owner records it on the private admin page (case_decisions table, only
# their signed-in account can write it) and the next refresh applies it to the case.
GATES = {
    "containment_sev1_sev2": True,  # containment on a Sev 1 or Sev 2 case
    "blocks_business_system": True,  # any step that isolates or takes down a business system
    "close_as_false_positive": True,  # closing a case as a false positive
}
BUSINESS_BLOCK = ("isolate", "take offline", "shut down", "disable the account", "disconnect")


def gate(case: dict, steps: list[str], kind: str = "containment") -> list[str]:
    """Why a human must sign this off, in plain words; empty when the agents may go ahead alone."""
    why = []
    if kind == "close_fp":
        return ["it closes a case as a false positive"] if GATES["close_as_false_positive"] else []
    if GATES["containment_sev1_sev2"] and case.get("severity") in ("critical", "high"):
        why.append("it is containment on a Sev 1 or Sev 2 case")
    if GATES["blocks_business_system"] and any(w in s.lower() for s in steps for w in BUSINESS_BLOCK):
        why.append("a step would isolate or take down a business system")
    return why


def approvals(cases: list[dict], events: dict[str, dict], at: str) -> list[dict]:
    """Every containment the desk proposed. The SOC Manager agent pre-approves each one; a human
    analyst gives the final yes where a gate applies, from the private admin page; the public site
    shows the decision once the next refresh applies it. False positive closes wait for a human too."""
    lane = []
    for c in cases:
        e = events.get(c["event_id"]) or {}
        steps = (c.get("playbook") or {}).get("steps") or []
        appr = c.get("approval") or {}
        if c["state"] == "Response recommended" or (appr and c["state"] != "Closed"):
            action = (e.get("analysis") or {}).get("action") or (steps[0] if steps else "")
            if not action:
                continue
            why = appr.get("why") or gate(c, steps)
            st = appr.get("status") or "waiting"
            status = {
                "waiting": "Pre-approved by the SOC Manager, waiting for the human analyst",
                "approved": f"Approved by {appr.get('by') or 'the SOC Manager'}",
                "sent back": "Sent back by the human analyst for more evidence",
            }.get(st, st)
            if not why and st == "waiting":
                status = "Approved by the SOC Manager; no human needed under the rules"
            lane.append(
                {
                    "case": c["id"],
                    "title": c["title"],
                    "severity": c["severity"],
                    "agent": "Johan",
                    "action": action,
                    "pre_approved_by": "Thandi",
                    "needs": "human" if why else "agents",
                    "why_human": why,
                    "decision": st,
                    "decided_by": appr.get("by"),
                    "decided_at": appr.get("at"),
                    "decision_note": appr.get("note"),
                    "status": status,
                    "since": appr.get("since")
                    or next(
                        (h["at"] for h in c["history"] if h["state"] == "Response recommended"),
                        c.get("opened_at"),
                    ),
                }
            )
        elif c["state"] == "Closed" and len(c.get("history", [])) <= 3:
            lane.append(
                {
                    "case": c["id"],
                    "title": c["title"],
                    "severity": c["severity"],
                    "agent": "Zanele",
                    "action": "Label the case a false positive: it left the feeds within two refreshes.",
                    "pre_approved_by": "Thandi",
                    "needs": "human",
                    "why_human": gate(c, [], "close_fp"),
                    "status": "Pre-approved by the SOC Manager, waiting for a human analyst",
                    "since": c.get("updated_at") or c["opened_at"],
                }
            )
    return lane


def share(cases: list[dict], lane: list[dict]) -> dict:
    """How the work splits: decisions agents took alone, and those waiting on a human."""
    agent_steps = sum(len(c.get("history", [])) for c in cases)
    human = sum(1 for x in lane if x["needs"] == "human")
    total = agent_steps + human
    return {
        "agent_decisions": agent_steps,
        "human_decisions": human,
        "agent_share": round(agent_steps / total, 3) if total else 1.0,
        "gates": [k for k, on in GATES.items() if on],
    }
