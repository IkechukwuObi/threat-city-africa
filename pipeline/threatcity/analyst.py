"""Analyst agents: four small, deterministic agents that read the gold layer and write an analysis
for every event, the way a SOC analyst would brief it.

1. Triage agent: why the event scored where it did against everything else this cycle.
2. Anomaly agent: statistical spike detection on the per country history. It compares the newest
   point with the median of the earlier points and scales the gap by the median absolute
   deviation (a robust z score), so one noisy refresh cannot fake a spike.
3. Behaviour agent: patterns in the source addresses behind the event. Addresses that turn up in
   more than one attack type, repeat reports, and how concentrated the sources are in one city.
4. Assessment agent: reads the other three and writes the assessment, a confidence level and the
   recommended action.

No language model writes any of this: every sentence is built from the numbers, so it can be
checked against the data and never claims more than the data shows.
"""

from __future__ import annotations

from datetime import datetime
from statistics import median

import polars as pl

SPIKE_Z = 3.5
RISING_Z = 2.0
MIN_BASELINE = 4

ACTION = {
    "SSH brute force": "Block the listed addresses at the edge, allow key only SSH logins, and "
    "search authentication logs for any success from these sources.",
    "Login brute force": "Turn on lockout and multi factor sign in for webmail, VPN and admin "
    "portals, and hunt for successful logins from the listed addresses.",
    "Web attack": "Put virtual patches on the web application firewall, block the listed "
    "addresses, and review web logs for exploitation attempts against public apps.",
    "Mail abuse": "Rate limit SMTP authentication, confirm the mail servers are not open "
    "relays, and block the listed senders at the gateway.",
    "Compromised host": "Treat traffic from these addresses as hostile, and pass the local ones "
    "to the network owners and the national CSIRT for clean up.",
    "Botnet C2": "Block these command servers at the firewall and DNS, and investigate any "
    "internal machine that has contacted them, since it is likely infected.",
    "Scanning": "Block the ranges at the perimeter, close services that do not need to face "
    "the internet, and watch for follow up exploitation from the same networks.",
    "Exploited vulnerability": "Patch before the CISA deadline, hunt for signs of compromise on "
    "the product, and isolate any instance that cannot be patched yet.",
}

SPOKEN_ACTION = {
    "SSH brute force": "block these addresses at the edge, move SSH to keys only, and check your "
    "logs for any login that got through.",
    "Login brute force": "switch on lockout and multi factor sign in for webmail, VPN and admin "
    "portals, then hunt for logins that succeeded.",
    "Web attack": "push virtual patches to your web application firewall and review web logs "
    "for exploitation attempts.",
    "Mail abuse": "rate limit mail logins, make sure no server is an open relay, and block these "
    "senders at the gateway.",
    "Compromised host": "treat this traffic as hostile, and report local addresses to the "
    "network owners and the national CSIRT.",
    "Botnet C2": "block these command servers and check for machines that contacted them.",
    "Scanning": "block these ranges at the perimeter and close anything that does not need to "
    "face the internet.",
    "Exploited vulnerability": "patch before the deadline, hunt for signs of compromise, and "
    "isolate anything you cannot patch yet.",
}


SHORT = {
    "United States of America": "the United States",
    "United Kingdom": "the United Kingdom",
    "Netherlands": "the Netherlands",
    "Russian Federation": "Russia",
}


def _name(country: str | None) -> str:
    return SHORT.get(country or "", country or "this source")


def _pct(a: float, b: float) -> int:
    return round(100 * (a - b) / b) if b else 0


def robust_z(series: list[int]) -> dict | None:
    """Score the newest point against the earlier ones. Zeros are slots before the country
    appeared, so they are left out of the baseline."""
    points = [v for v in series if v > 0]
    if len(points) < MIN_BASELINE + 1:
        return None
    *base, last = points
    med = median(base)
    mad = median(abs(v - med) for v in base)
    # A perfectly flat baseline has no spread; use 1 percent of the median so the score stays finite.
    scale = max(mad, 0.01 * med, 1.0)
    z = 0.6745 * (last - med) / scale
    state = (
        "spike" if z >= SPIKE_Z else "rising" if z >= RISING_Z else "falling" if z <= -RISING_Z else "steady"
    )
    return {"value": last, "median": round(med), "z": round(z, 1), "state": state, "points": len(base)}


def _types(df: pl.DataFrame) -> pl.Expr:
    """How many attack types each address was listed for (one row per address, all its lists)."""
    if "finding_categories" in df.columns:
        return pl.col("finding_categories").fill_null("").str.count_matches(",") + 1
    return pl.lit(1)


def _behaviour(net: pl.DataFrame, iso2: str | None, category: str | None) -> dict | None:
    if not iso2 or net.height == 0:
        return None
    here = net.filter(pl.col("src_country") == iso2)
    if category and category != "Scanning":
        here = here.filter(pl.col("finding_category") == category)
    if here.height == 0:
        return None
    per_ip = here.group_by("src_ip").agg(
        _types(here).max().alias("types"), pl.col("count").max().alias("reports")
    )
    n = per_ip.height
    multi = per_ip.filter(pl.col("types") >= 2).height
    repeat = per_ip.filter(pl.col("reports") >= 2).height
    return {"sources": n, "multi_vector": multi, "repeat": repeat}


def _triage(e: dict, rank: int, total: int, now: datetime) -> str:
    sev = e["severity"]
    if e["kind"] == "exploited":
        age = (now.date() - datetime.fromisoformat(e["observed_at"]).date()).days
        when = "today" if age <= 0 else "yesterday" if age == 1 else f"{age} days ago"
        ransom = " and is linked to ransomware" if "ransomware" in e["detail"].lower() else ""
        return (
            f"Scored {e['score']:.0f} ({sev}): CISA confirmed exploitation in the wild, added {when}{ransom}. "
            f"Ranked {rank} of {total} findings."
        )
    if e["kind"] == "network":
        return (
            f"Scored {e['score']:.0f} ({sev}) on the volume of hostile connections SANS ISC sensors logged "
            f"from these ranges. Ranked {rank} of {total} findings."
        )
    if e["kind"] == "home":
        return (
            f"Scored {e['score']:.0f} ({sev}): it is local. Every South African address on a block list is "
            f"a likely compromised host on a local network. Ranked {rank} of {total} findings."
        )
    return (
        f"Scored {e['score']:.0f} ({sev}) on the number of distinct malicious sources, against the largest "
        f"wave this cycle. Ranked {rank} of {total} findings."
    )


def _anomaly_text(a: dict | None, where: str) -> str:
    if not a:
        return f"Baseline for {where} is still building, so no spike call yet."
    pct = _pct(a["value"], a["median"])
    rel = "level with the" if abs(pct) < 1 else f"{abs(pct)} percent {'above' if pct >= 0 else 'below'}"
    words = {
        "spike": "a statistically significant spike",
        "rising": "rising above normal",
        "falling": "dropping below normal",
        "steady": "within normal range",
    }[a["state"]]
    return (
        f"{where}: {a['value']:,} malicious sources now against a median of {a['median']:,} over the last "
        f"{a['points']} refreshes, {rel} baseline (robust z {a['z']}), {words}."
    )


def _behaviour_text(b: dict | None, e: dict) -> str | None:
    if not b:
        return None
    parts = [f"{b['sources']:,} source addresses"]
    if b["multi_vector"]:
        parts.append(f"{b['multi_vector']:,} on more than one attack list")
    if b["repeat"]:
        parts.append(f"{b['repeat']:,} reported more than once")
    text = ", ".join(parts) + "."
    if e.get("precision") == "province" and e.get("region") and e.get("city_share"):
        text += f" {round(100 * e['city_share'])} percent resolve to {e['region']}."
    return text


def _confidence(e: dict, a: dict | None, b: dict | None) -> str:
    if e["kind"] == "exploited":
        return "high"
    big = (b or {}).get("sources", e.get("metric") or 0) >= 100
    if a and a["points"] >= 8 and big:
        return "high"
    return "medium" if big or a else "low"


def _assessment(e: dict, a: dict | None, b: dict | None) -> str:
    where = e.get("country") or "worldwide"
    if e["kind"] == "exploited":
        return "Active exploitation is confirmed, so any exposed instance should be treated as at risk now."
    if a and a["state"] == "spike":
        lead = f"Activity from {where} has jumped well past its recent baseline"
    elif a and a["state"] == "rising":
        lead = f"Activity from {where} is climbing above its recent baseline"
    elif a and a["state"] == "falling":
        lead = f"Activity from {where} is easing, but remains on the queue"
    else:
        lead = f"This is sustained activity from {where} rather than a sudden burst"
    tail = ""
    if b and b["sources"] and b["multi_vector"] / b["sources"] >= 0.05:
        tail = ", and the overlap across attack types is typical of automated tooling"
    return lead + tail + "."


def _spoken(e: dict, a: dict | None, b: dict | None) -> list[str]:
    """What Martin says on the analysis desk. Rounded so recorded clips survive small changes."""
    lines: list[str] = []
    where = _name(e.get("country"))
    if e["kind"] == "exploited":
        lines.append(
            "My read: this one is confirmed exploitation, not a theory, so exposure is the only question that matters."
        )
    elif a:
        pct = _pct(a["value"], a["median"])
        if a["state"] in ("spike", "rising"):
            lines.append(
                f"My anomaly agent has {where} running about {abs(round(pct, -1)) or abs(pct)} percent above its "
                f"recent baseline, which it scores as {'a genuine spike' if a['state'] == 'spike' else 'a rising trend'}."
            )
        elif a["state"] == "falling":
            lines.append(
                f"My anomaly agent shows {where} easing off its recent baseline, so this is fading, not growing."
            )
        else:
            lines.append(
                f"My anomaly agent shows {where} holding steady against its baseline, so this is persistent pressure, not a burst."
            )
    else:
        lines.append("The baseline is still building, so I'm not calling this a spike yet.")
    if b and b["sources"] >= 20 and b["multi_vector"] / b["sources"] >= 0.05:
        share = round(100 * b["multi_vector"] / b["sources"], -1) or round(
            100 * b["multi_vector"] / b["sources"]
        )
        amount = "nearly all" if share >= 95 else f"about {share:.0f} percent"
        lines.append(
            f"The behaviour agent found {amount} of these addresses on more than one attack list, "
            "which is typical of automated tooling."
        )
    cat = e.get("category") or ""
    if cat in SPOKEN_ACTION:
        lines.append(f"My recommendation: {SPOKEN_ACTION[cat]}")
    return lines


def _za(net: pl.DataFrame, e: dict) -> int | None:
    """South African addresses on the same attack list as this finding: the home angle."""
    if e["kind"] == "exploited" or net.height == 0 or "src_country" not in net.columns:
        return None
    here = net.filter(pl.col("src_country") == "ZA")
    cat = e.get("category")
    if cat and cat not in ("Scanning", "Compromised host") and "finding_category" in net.columns:
        here = here.filter(pl.col("finding_category") == cat)
    return here.select(pl.col("src_ip").n_unique()).item() if here.height else 0


def speaker(line: str) -> str:
    """The SOC agent accountable for one spoken analysis line, shown on screen while it plays."""
    low = line.lower()
    if low.startswith("my recommendation"):
        return "Lungisa"
    if "behaviour agent" in low:
        return "Lwazi"
    if "anomaly agent" in low or "baseline" in low:
        return "Dumo"
    return "Khetha"


def analyse(events: dict, net: pl.DataFrame, history: dict | None, now: datetime) -> dict:
    """Write an analysis into every event. Returns the same dict for convenience."""
    series = (history or {}).get("series", {})
    ranked = sorted(events["events"], key=lambda e: e["score"], reverse=True)
    rank = {e["id"]: i + 1 for i, e in enumerate(ranked)}
    for e in events["events"]:
        iso = e.get("iso2")
        a = robust_z(series[iso]) if iso and iso in series and e["kind"] != "exploited" else None
        b = None if e["kind"] == "exploited" else _behaviour(net, iso, e.get("category"))
        signals = [{"agent": "Khetha", "finding": _triage(e, rank[e["id"]], len(ranked), now)}]
        if e["kind"] != "exploited":
            signals.append({"agent": "Dumo", "finding": _anomaly_text(a, e.get("country") or "Worldwide")})
        bt = _behaviour_text(b, e)
        if bt:
            signals.append({"agent": "Lwazi", "finding": bt})
        e["analysis"] = {
            "za_sources": _za(net, e),
            "anomaly": a,
            "behaviour": b,
            "signals": signals,
            "trend": a["state"] if a else None,
            "z": a["z"] if a else None,
            "assessment": _assessment(e, a, b),
            "confidence": _confidence(e, a, b),
            "action": ACTION.get(e.get("category") or "", "Review and block the listed sources."),
            "lines": (lines := _spoken(e, a, b)),
            "speakers": [speaker(x) for x in lines],
        }
    return events
