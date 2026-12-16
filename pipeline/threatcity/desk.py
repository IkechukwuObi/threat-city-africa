"""The 24/7 desk: a running order of segments that the site plays on a loop.

Each segment is one critical or high finding, or one news story Indaba found, and each line in
it is spoken by one agent and carries the evidence behind it (a link to the source). When there are
too few critical and high findings, medium ones join the queue. South Africa comes first.

Every line is built from this refresh's data. The wording rotates between refreshes so the desk does
not repeat itself word for word, and the open model (see desk_ai.py) rewrites the top segments into
fresh analysis, checked against the same facts.
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from pathlib import Path

from .analyst import SPOKEN_ACTION
from .roster import roster

MIN_SEGMENTS = 6
MAX_FINDINGS = 10
MAX_NEWS = 8
CATEGORY = {
    "SSH brute force": "SSH brute force",
    "Login brute force": "login brute force",
    "Web attack": "web application exploitation",
    "Mail abuse": "mail server abuse",
    "Compromised host": "malicious activity",
    "Botnet C2": "botnet command servers",
    "Scanning": "scanning",
    "Exploited vulnerability": "exploitation",
}
SHORT = {
    "United States of America": "the United States",
    "United Kingdom": "the United Kingdom",
    "Netherlands": "the Netherlands",
    "Russian Federation": "Russia",
}
# Who each kind of activity puts at risk, said plainly in the hook.
AT_RISK = {
    "SSH brute force": "servers that still accept password logins",
    "Login brute force": "accounts protected only by a password",
    "Web attack": "websites and online shops",
    "Mail abuse": "mail servers and inboxes",
    "Compromised host": "the networks those machines sit on",
    "Botnet C2": "any machine already infected and calling home to these servers",
    "Scanning": "any service left open to the internet",
}
TECHNIQUE_NAME = {
    "T1190": "Exploit public facing application",
    "T1110": "Brute force",
    "T1595": "Active scanning",
    "T1566": "Phishing",
    "T1584": "Compromised infrastructure",
    "T1071": "Command and control",
}
CITIZEN = {
    "SSH brute force": "For anyone running a server at home or at work, that means keys only logins and no default passwords.",
    "Login brute force": "For ordinary South Africans, the defence is a strong, unique password and multi factor sign in on email and banking.",
    "Web attack": "If your business runs a website or an online shop, make sure its plugins and platform are up to date.",
    "Mail abuse": "Expect more spam and phishing in inboxes, so treat unexpected links and attachments with suspicion.",
    "Compromised host": "Many of these are home routers and small office servers, so a router update and a changed default password go a long way.",
    "Botnet C2": "These servers give orders to infected machines, so block them at the firewall and check for any machine that talks to them.",
    "Scanning": "Scanning is how attackers find open doors, so close any service at home or at work that does not need to face the internet.",
}
TOPIC_ADVICE = {
    "Ransomware": "If you run a business, check that your backups are offline and that you have tested a restore.",
    "Data breach": "If you are a customer, watch for phishing that uses your details, and change any password you reused.",
    "Scam and fraud": "Never share a one time PIN, and call your bank on the number on your card if a message feels off.",
    "Vulnerability": "Install the vendor update as soon as it is out, at work and at home.",
    "Malware": "Install apps only from official stores and keep your phone and computer updated.",
    "Outage and attack": "Expect possible disruption, and rely on the organisation's official channels for updates.",
    "Policy and regulation": "Businesses should check what it means for their POPIA obligations.",
    "Industry and investment": "It shows where the money in defence is going, and the threats it is meant to stop are the ones on this desk.",
    "Security news": "Keep your devices updated and turn on multi factor sign in wherever it is offered.",
}
CONSUMER = re.compile(
    r"\b(windows|whatsapp|chrome|android|ios|iphone|macos|safari|firefox|edge|office|outlook|samsung)\b", re.I
)


def _h(s: str) -> int:
    return int(hashlib.sha1(s.encode()).hexdigest()[:8], 16)


def pick(options: list[str], cycle: int, salt: str) -> str:
    """Rotate between phrasings: a new one each refresh, different for each item."""
    return options[(cycle + _h(salt)) % len(options)]


def _where(country: str | None) -> str:
    return SHORT.get(country or "", country or "worldwide")


def _n(x: float | int) -> str:
    """Spoken counts: exact below 100, then rounded and said as "about", so a line still holds
    when a count moves by a handful between refreshes (and its audio clip can be reused)."""
    x = int(x)
    if x < 100:
        return str(x)
    step = 10 if x < 1000 else 100 if x < 10000 else 1000
    r = round(x / step) * step
    return f"{r:,}" if r == x else f"about {r:,}"


def _ago(iso: str, now: datetime) -> str:
    mins = max(0, int((now - datetime.fromisoformat(iso)).total_seconds() // 60))
    if mins < 60:
        return "within the hour"
    hours = mins // 60
    if hours < 24:
        return f"{hours} hour{'s' if hours != 1 else ''} ago"
    days = hours // 24
    return "yesterday" if days == 1 else f"{days} days ago"


def _place(e: dict) -> str:
    if e.get("global"):
        return "worldwide"
    if e.get("precision") == "province" and e.get("region"):
        return f"{e['region']}, South Africa"
    return _where(e.get("country"))


def _line(agent: str, text: str, label: str | None = None, url: str | None = None) -> dict:
    out = {"agent": agent, "text": text}
    if url and url.startswith("https://"):
        out["cite"] = {"label": label or "Source", "url": url}
    return out


def finding_lines(e: dict, case: dict | None, cycle: int, lead: bool, now: datetime) -> list[dict]:
    a = e.get("analysis") or {}
    sev = e["severity"]
    salt = e["id"]
    src, url = e.get("source_name") or "Source", e.get("source_url")
    title, place = e["title"], _place(e)
    if e.get("kind") == "breach":
        return _breach_lines(e, sev, src, url, cycle, salt)
    # "Mail abuse surge from China, China" says the place twice.
    at = "" if place == "worldwide" or _where(e.get("country")).lower() in title.lower() else f", {place}"
    if e.get("global"):
        at = ", worldwide"
    cat = CATEGORY.get(e.get("category") or "", "malicious activity")
    where = _where(e.get("country"))
    lines: list[dict] = []

    # Three beats, and never more than the source says.
    # 1. Izwi, the SOC Lead, speaks only on Sev 1 (critical) and Sev 2 (high). Below that the
    #    Tier 1 analyst opens the case without a lead in, the way a quiet queue works.
    risk = AT_RISK.get(e.get("category") or "", "organisations with systems on the internet")
    if e["kind"] == "exploited":
        product = title.replace(" under active exploitation", "")
        risk = f"anyone running {product}"
    elif e["kind"] == "home":
        risk = "the South African networks those addresses sit on"
    sevn = {"critical": 1, "high": 2}.get(sev)
    if sevn:
        head = pick(
            [
                f"Sev {sevn} on the board. {title}{at}. It puts {risk} at risk.",
                f"Sev {sevn}, all eyes. {title}{at}, a risk to {risk}.",
            ],
            cycle,
            salt,
        )
        lines.append(_line("anchor", head, src, url))

    # 2. Khetha, the analyst read: technique, confidence and source, in one line.
    technique = TECHNIQUE_NAME.get(e.get("technique") or "", "")
    conf = a.get("confidence") or "high"
    if e["kind"] == "exploited":
        age = (now.date() - datetime.fromisoformat(e["observed_at"]).date()).days
        when = "today" if age <= 0 else "yesterday" if age == 1 else f"{age} days ago"
        ransom = (
            ", and CISA links it to ransomware campaigns"
            if "ransomware" in e.get("detail", "").lower()
            else ""
        )
        read = pick(
            [
                f"{technique or 'Exploitation of a known flaw'}. Rated {sev}, confidence {conf}: CISA lists it as exploited in the wild, added {when}{ransom}.",
                f"My read: rated {sev} with {conf} confidence, because CISA confirmed exploitation in the wild and added it {when}{ransom}.",
            ],
            cycle,
            salt,
        )
    else:
        m = e.get("metric") or 0
        unit = "hostile address ranges" if e["kind"] == "network" else "malicious addresses"
        trend = ""
        an = a.get("anomaly")
        if an and an.get("state") in ("spike", "rising") and an.get("median"):
            trend = f" That is above its baseline median of {_n(an['median'])}."
        read = pick(
            [
                f"{technique or cat.capitalize()}. Rated {sev}, confidence {conf}: the {src} shows {_n(m)} {unit} from {where} this cycle.{trend}",
                f"My read: {(technique or cat).lower()}, rated {sev} with {conf} confidence. The {src} lists {_n(m)} {unit} from {where} this cycle.{trend}",
                f"Technique: {(technique or cat).lower()}. I rate it {sev}, confidence {conf}, on {_n(m)} {unit} from {where} in the {src} this cycle.{trend}",
            ],
            cycle,
            salt,
        )
    if not sevn:
        read = f"{title}{at}. " + read
    lines.append(_line("sentinel", read, src, url))

    # 3. Lungisa, the action: one line for a person or a business.
    if e["kind"] == "exploited":
        product = title.replace(" under active exploitation", "")
        act = (
            f"If you use {product}, install the latest update today."
            if CONSUMER.search(product)
            else f"If your organisation runs {product}, patch it today and check for signs of compromise."
        )
    elif e["kind"] == "home":
        act = CITIZEN["Compromised host"]
    else:
        act = SPOKEN_ACTION.get(e.get("category") or "") or CITIZEN.get(e.get("category") or "", "")
    if act:
        lines.append(
            _line(
                "marshal",
                pick(["Do this now:", "What to do:", "The action:"], cycle, salt) + " " + act,
                src,
                url,
            )
        )
    return [x for x in lines if x["text"].strip()]


def _breach_lines(e: dict, sev: str, src: str, url: str | None, cycle: int, salt: str) -> list[dict]:
    """A reported breach: what the outlets say, how many say it, and what a reader should do."""
    outlets = e.get("outlets") or [src]
    n = len(outlets)
    lines = []
    sevn = {"critical": 1, "high": 2}.get(sev)
    if sevn:
        lines.append(_line("anchor", f"Sev {sevn} on the board. {e['title']}.", src, url))
    who = outlets[0] if n == 1 else f"{n} outlets, {', '.join(outlets[:3])}"
    lines.append(
        _line(
            "sentinel",
            pick(
                [
                    f"{'' if sevn else e['title'] + '. '}Reported by {who}. Rated {sev}; one report alone stays capped until a second source confirms it.",
                    f"{'' if sevn else e['title'] + '. '}My read: rated {sev}, on reports from {who}.",
                ],
                cycle,
                salt,
            )
            if n == 1
            else f"{'' if sevn else e['title'] + '. '}Reported by {who}. Rated {sev}.",
            src,
            url,
        )
    )
    lines.append(
        _line(
            "marshal",
            "What to do: if you deal with the organisation named, change your password there and watch for phishing that uses the leak.",
            src,
            url,
        )
    )
    return lines


def news_lines(n: dict, cycle: int, now: datetime) -> list[dict]:
    salt = n["id"]
    ago = _ago(n["published"], now)
    lines = [
        _line(
            "lookout",
            pick(
                [
                    f"From {n['outlet']}, {ago}: {n['title']}.",
                    f"{n['outlet']} is reporting, {ago}: {n['title']}.",
                    f"On the wires {ago}, {n['outlet']}: {n['title']}.",
                ],
                cycle,
                salt,
            ).replace("..", "."),
            n["outlet"],
            n["url"],
        )
    ]
    advice = TOPIC_ADVICE.get(n.get("topic") or "", TOPIC_ADVICE["Security news"])
    conf = n.get("sa_confidence") or ("high" if n.get("sa") else "none")
    lead = {
        "certain": f"This notice comes straight from {n['outlet']}, a South African body.",
        "high": "This one is about South Africa; the report names it.",
        "low": "This comes from a South African outlet, but the report itself does not name South Africa.",
        "none": "The report does not name South Africa, but the lesson travels.",
    }[conf]
    lines.append(_line("tracker", f"{lead} Source: {n['outlet']}.", n["outlet"], n["url"]))
    lines.append(_line("marshal", f"What to do: {advice}", n["outlet"], n["url"]))
    return lines


def facts_key(seg: dict) -> str:
    """Changes when the facts behind a segment change, not when only the wording rotates."""
    nums = sorted({n for line in seg["lines"] for n in re.findall(r"\d[\d,.]*", line["text"])})
    agents = sorted({line["agent"] for line in seg["lines"]})
    raw = "|".join([seg["title"], seg["severity"], seg["place"], *nums, *agents])
    return hashlib.sha1(raw.encode()).hexdigest()[:12]


def _za_first(e: dict) -> int:
    return 0 if e.get("iso2") == "ZA" or e["kind"] == "home" else 1


def build(events: dict, news: list[dict], soc: dict, now: datetime) -> dict:
    cycle = int(now.timestamp() // 900)
    order = {"critical": 0, "high": 1, "medium": 2}
    # South Africa first: a critical anywhere still leads, then every home finding, then the rest.
    evs = sorted(
        events["events"],
        key=lambda e: (e["severity"] != "critical", _za_first(e), order[e["severity"]], -e["score"]),
    )
    pool = [e for e in evs if e["severity"] in ("critical", "high")]
    if len(pool) < MIN_SEGMENTS:
        pool = evs[: max(MIN_SEGMENTS, len(pool))]
    pool = pool[:MAX_FINDINGS]
    cases = {c["event_id"]: c for c in soc.get("cases", []) if c["state"] != "Closed"}
    findings = [
        {
            "id": e["id"],
            "kind": "finding",
            "event_id": e["id"],
            "severity": e["severity"],
            "title": e["title"],
            "place": _place(e),
            "lines": finding_lines(e, cases.get(e["id"]), cycle, i == 0, now),
        }
        for i, e in enumerate(pool)
    ]
    stories = [
        {
            "id": n["id"],
            "kind": "news",
            "severity": "high" if n.get("sa") else "medium",
            "title": n["title"],
            "place": "South Africa" if n.get("sa") else "Worldwide",
            "outlet": n["outlet"],
            "url": n["url"],
            "published": n["published"],
            "sa": bool(n.get("sa")),
            "sa_confidence": n.get("sa_confidence") or ("high" if n.get("sa") else "none"),
            "official": bool(n.get("official")),
            "lines": news_lines(n, cycle, now),
        }
        for n in news[:MAX_NEWS]
    ]
    # Two findings, then a story, and so on.
    segments, fi, si = [], 0, 0
    while fi < len(findings) or si < len(stories):
        for _ in range(2):
            if fi < len(findings):
                segments.append(findings[fi])
                fi += 1
        if si < len(stories):
            segments.append(stories[si])
            si += 1
    for s in segments:
        s["facts_key"] = facts_key(s)
    return {
        "generated_at": now.isoformat(),
        "cycle": cycle,
        "roster": roster(),
        "counts": {
            "findings": len(findings),
            "critical": sum(1 for f in findings if f["severity"] == "critical"),
            "high": sum(1 for f in findings if f["severity"] == "high"),
            "news": len(stories),
            "sa_news": sum(1 for s in stories if s["sa"]),
        },
        "segments": segments,
    }


def write(path: Path, desk: dict) -> None:
    path.write_text(json.dumps(desk, separators=(",", ":")))


# Callbacks for a line the desk has already said: same agent, fresh words, no new claim.
CALLBACKS: dict[str, list[str]] = {
    "marshal": [
        "On {t}, my advice is the one I gave earlier, so act on it today.",
        "For {t}, the same response applies as before. Do not wait on it.",
        "{t}: the steps I set out earlier cover this one too.",
        "Same playbook for {t}, and the clock is running.",
    ],
    "tracker": [
        "For South Africa, {t} carries the same lesson as the earlier case.",
        "The local angle on {t} matches what I said before.",
        "{t}: same message for South African teams as earlier.",
    ],
    "custodian": [
        "{t} is logged and tracked like the others.",
        "I have {t} on the case board.",
    ],
}


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def _topic(seg: dict) -> str:
    words = re.sub(r" under active exploitation$", "", seg.get("title") or "").split()
    if seg.get("kind") == "news" or not words or len(words) > 7:
        return "this story" if seg.get("kind") == "news" else "this one"
    return " ".join(words).rstrip(".,:;")


def dedupe(desk: dict, heard: set[str]) -> int:
    """No line is spoken twice: not within this running order, and not one already aired on an
    earlier refresh. A repeat gets a callback in the same agent's voice, or is left out. Each
    segment keeps its opening line, which carries the headline facts. Clips are made from the
    final text, so this covers the spoken audio too. Returns how many lines changed."""
    seen = set(heard)
    changed = 0
    for seg in desk.get("segments", []):
        kept = []
        for i, line in enumerate(seg["lines"]):
            key = _norm(line["text"])
            if key not in seen or i == 0:
                seen.add(key)
                kept.append(line)
                continue
            changed += 1
            options = CALLBACKS.get(line["agent"], [])
            start = _h(seg.get("id") or seg.get("title") or "") % max(1, len(options))
            for c in options[start:] + options[:start]:
                alt = c.format(t=_topic(seg))
                alt = alt[0].upper() + alt[1:]
                if _norm(alt) not in seen:
                    seen.add(_norm(alt))
                    kept.append({**line, "text": alt, "notes": [], "was": line["text"]})
                    break
        seg["lines"] = kept
    return changed
