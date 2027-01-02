"""Breach headlines become findings, so a reported breach reaches the case queue, not only the ticker.

Lerato reads the news and advisories. Any story that reports a breach, leak, ransomware attack or
cyber incident is a candidate. The same incident reported by several outlets is one finding: stories
are grouped by the organisation they name, or by near identical headlines. A finding goes on the
board when it concerns South Africa, or when it is a major global incident (two or more outlets, an
official breach notice, or a Have I Been Pwned entry of a million accounts or more).

Organisations are named only as the source names them, and every finding links each report.
"""

from __future__ import annotations

import hashlib
import re
from datetime import datetime

BREACH = re.compile(
    r"\b(data breach|breach(?:ed|es)?|data leak|leak(?:ed|s)?|ransomware|cyber ?-?attack(?:s|ed)?|"
    r"hack(?:ed|ers?)?|"
    r"compromised|exposed (?:data|records|customer)|stolen data|extortion|cyber incident|security incident|"
    r"breached accounts|systems? (?:down|offline))\b",
    re.I,
)
NOT_INCIDENT = re.compile(
    r"\b(how to|tips|what is|explained|webinar|podcast|breach of contract|opinion|guide to|lessons from|"
    r"sponsored|partner content|is your)\b|\?$",
    re.I,
)
OFFICIAL = {"Information Regulator", "SABRIC", "SANReN CSIRT", "SA Government"}
HIBP = "Have I Been Pwned"
# Words that start with a capital in headlines but are not an organisation's name.
STOP = set(
    """a an the and or of in on at to for from with by after as into over amid via new news south africa
    african sa global world report reports reported says said confirms confirmed hit hits hackers hacker
    breach breaches data leak leaks ransomware attack attacks cyber cyberattack incident security
    millions million thousands customers users accounts records exposed stolen alleged probe police
    government department minister city hospital bank banks company group firm us uk eu china russia
    north korea iran chinese russian microsoft windows google apple linux android ios chrome monday
    tuesday wednesday thursday friday saturday sunday january february march april may june july august
    september october november december top big major largest biggest""".split()
)


def is_incident(n: dict) -> bool:
    blob = f"{n.get('title', '')} {n.get('summary', '')}"
    if n.get("outlet") == HIBP:
        return True
    return bool(BREACH.search(blob)) and not NOT_INCIDENT.search(n.get("title", ""))


def org_of(title: str) -> str | None:
    """The first run of capitalised words that is not a stop word: the organisation the headline names."""
    if " - " in title and title.rstrip().endswith("accounts"):
        return title.split(" - ")[0].strip() or None
    words = re.findall(r"[A-Za-z][\w&.'-]*", title)
    run: list[str] = []
    best: list[str] = []
    for w in words:
        clean = w.strip(".'-")
        cap = clean[:1].isupper() or clean.isupper()
        if cap and clean.lower() not in STOP and len(clean) > 1:
            run.append(clean)
        else:
            if run and not best:
                best = run
            run = []
    if run and not best:
        best = run
    return " ".join(best[:4]) if best else None


def _tokens(title: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", title.lower()) if w not in STOP and len(w) > 2}


def _accounts(n: dict) -> int:
    m = re.search(r"([\d,]+) breached accounts", n.get("title", ""))
    return int(m.group(1).replace(",", "")) if m else 0


def group(items: list[dict]) -> list[list[dict]]:
    """Stories about the same incident, by named organisation or near identical headlines."""
    groups: list[tuple[str | None, set[str], list[dict]]] = []
    for n in sorted(items, key=lambda x: x.get("published", "")):
        org = org_of(n.get("title", ""))
        key = org.lower() if org else None
        toks = _tokens(n.get("title", ""))
        for gk, gt, members in groups:
            same_org = key and gk and (key == gk or key in gk or gk in key)
            overlap = len(toks & gt) / max(1, len(toks | gt))
            if same_org or overlap >= 0.5:
                members.append(n)
                gt |= toks
                break
        else:
            groups.append((key, set(toks), [n]))
    return [g[2] for g in groups]


def finding(members: list[dict], now: datetime) -> dict | None:
    outlets = sorted({m["outlet"] for m in members})
    za = any(m.get("sa") for m in members)
    official = any(m["outlet"] in OFFICIAL for m in members)
    accounts = max((_accounts(m) for m in members), default=0)
    major = len(outlets) >= 2 or official or accounts >= 1_000_000
    if not (za or major):
        return None
    lead = next((m for m in members if m["outlet"] in OFFICIAL), None) or members[0]
    org = org_of(lead["title"])
    ransom = any("ransomware" in f"{m['title']} {m.get('summary', '')}".lower() for m in members)
    if za:
        severity = "high" if len(outlets) >= 2 or official or ransom else "medium"
        score = min(95.0, 70.0 + 8 * (len(outlets) - 1) + (6 if official else 0) + (4 if ransom else 0))
    else:
        severity = "high" if len(outlets) >= 3 else "medium"
        score = min(80.0, 55.0 + 6 * (len(outlets) - 1) + (5 if accounts >= 10_000_000 else 0))
    key = (org or lead["title"]).lower()
    eid = "breach-" + hashlib.sha1(re.sub(r"\W+", " ", key).strip().encode()).hexdigest()[:10]
    first = min(m["published"] for m in members)
    reports = [
        {"outlet": m["outlet"], "title": m["title"], "url": m["url"], "published": m["published"]}
        for m in members
    ]
    told = ", ".join(outlets)
    plural = "" if len(outlets) == 1 else "s"
    summary = (lead.get("summary") or "").strip()
    detail = f"{lead['outlet']} reports: {summary or lead['title']}" + (
        f" Also reported by {', '.join(o for o in outlets if o != lead['outlet'])}."
        if len(outlets) > 1
        else ""
    )
    single = len(outlets) == 1 and not official
    return {
        "id": eid,
        "kind": "breach",
        "category": "Data breach",
        "technique": None,
        "title": lead["title"],
        "organisation": org,
        "severity": severity,
        "score": score,
        "metric": len(outlets),
        "outlets": outlets,
        "reports": reports[:8],
        "accounts": accounts or None,
        "country": "South Africa" if za else None,
        "iso2": "ZA" if za else None,
        "region": None,
        "global": True,
        "lat": None,
        "lng": None,
        "precision": "none",
        "observed_at": first,
        "first_seen": first,
        "new": False,
        "detail": detail,
        "summary": summary,
        "source_name": lead["outlet"],
        "source_url": lead["url"],
        "single_source": single,
        "evidence": "News report" if not official else "Official notice",
        "checks": {
            "by": "Mandla",
            "verdict": "capped" if single else "pass",
            "passed": len(outlets),
            "total": len(outlets),
            "sources": outlets,
        },
        "analysis": {
            "confidence": "high" if len(outlets) >= 2 or official else "medium",
            "signals": [
                {
                    "agent": "Lerato",
                    "finding": f"Reported by {len(outlets)} outlet{plural}: {told}.",
                }
            ],
            "action": (
                "If you are a customer of the organisation named, change your password there "
                "and watch for phishing that uses the leak."
            ),
        },
    }


def build(items: list[dict], now: datetime) -> list[dict]:
    """Findings from this refresh's stories, most serious first."""
    out = [f for g in group([n for n in items if is_incident(n)]) if (f := finding(g, now))]
    out.sort(key=lambda e: e["score"], reverse=True)
    return out
