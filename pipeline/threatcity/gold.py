"""Gold layer: turn silver tables into the small JSON files the 3D view reads."""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path

import polars as pl

from .config import HISTORY_POINTS, JOHANNESBURG, TOP_ARCS


def mask_ip(ip: str) -> str:
    a, b, c, _ = ip.split(".")
    return f"{a}.{b}.{c}.x"


def country_summary(net: pl.DataFrame) -> pl.DataFrame:
    return (
        net.filter(pl.col("src_country") != "ZZ")
        .group_by("src_country", "src_country_name", "src_lat", "src_lng", "src_continent")
        .agg(pl.len().alias("sources"), pl.col("count").sum().alias("attacks"))
        .sort(["sources", "attacks"], descending=True)
        .rename(
            {
                "src_country": "iso2",
                "src_country_name": "name",
                "src_lat": "lat",
                "src_lng": "lng",
                "src_continent": "continent",
            }
        )
    )


def build_latest(
    net: pl.DataFrame,
    feed: dict,
    fetched_at: datetime,
    mode: str,
    layer_counts: dict[str, int],
    kev_meta: dict,
) -> dict:
    countries = country_summary(net)
    total_sources = net.height
    total_attacks = int(net["count"].sum() or 0)
    africa = countries.filter(pl.col("continent") == "Africa")
    za = countries.filter(pl.col("iso2") == "ZA")
    top_ips = (
        net.sort("count", descending=True)
        .head(12)
        .select("src_ip", "src_country", "src_country_name", "count", "severity_id", "finding_category")
        .to_dicts()
    )
    for row in top_ips:
        row["src_ip"] = mask_ip(row["src_ip"])
    technique = {
        "SSH brute force": "T1110",
        "Login brute force": "T1110",
        "Web attack": "T1190",
        "Mail abuse": "T1110",
        "Compromised host": "T1584",
        "Botnet C2": "T1071",
    }
    categories = [
        {**row, "technique": technique.get(row["category"], "")}
        for row in net.group_by("finding_category")
        .agg(pl.len().alias("sources"))
        .sort("sources", descending=True)
        .rename({"finding_category": "category"})
        .to_dicts()
    ]
    # Leading behaviour per source country, so each arc can carry the colour of its attack type.
    lead = {
        r["src_country"]: r["finding_category"]
        for r in net.group_by("src_country", "finding_category")
        .agg(pl.len().alias("n"))
        .sort(["src_country", "n"], descending=[False, True])
        .unique("src_country", keep="first")
        .to_dicts()
    }
    arcs = [
        {
            "iso2": r["iso2"],
            "category": lead.get(r["iso2"], ""),
            "name": r["name"],
            "startLat": r["lat"],
            "startLng": r["lng"],
            "endLat": JOHANNESBURG["lat"],
            "endLng": JOHANNESBURG["lng"],
            "attacks": r["attacks"],
            "sources": r["sources"],
        }
        for r in countries.head(TOP_ARCS).to_dicts()
        if r["iso2"] != "ZA"
    ]
    located = int(net.filter(pl.col("src_country") != "ZZ").height)
    list_rows = sum(f["rows"] for f in feed.get("feeds", []))
    via = sorted({f["via"] for f in feed.get("feeds", [])})
    return {
        "generated_at": fetched_at.isoformat(),
        "data_mode": mode,
        "viewpoint": JOHANNESBURG,
        "totals": {
            "sources": total_sources,
            "attacks": total_attacks,
            "countries": countries.height,
            "located_pct": round(100 * located / total_sources, 1) if total_sources else 0,
            "africa_sources": int(africa["sources"].sum() or 0),
            "africa_attacks": int(africa["attacks"].sum() or 0),
            "za_sources": int(za["sources"].sum() or 0) if za.height else 0,
            "za_attacks": int(za["attacks"].sum() or 0) if za.height else 0,
        },
        "countries": countries.to_dicts(),
        "africa": africa.to_dicts(),
        "arcs": arcs,
        "categories": categories,
        "top_sources": top_ips,
        "top_ports": sorted(feed.get("topports", []), key=lambda p: p["records"], reverse=True)[:12],
        "dshield_subnets": feed.get("subnets", [])[:20],
        "layers": layer_counts,
        "feeds": [
            {
                "id": "blocklists",
                "name": "Open blocklists",
                "url": "https://www.blocklist.de",
                "rows": list_rows,
                "mode": mode,
                "via": ", ".join(via),
            },
            {
                "id": "dshield",
                "name": "SANS ISC DShield",
                "url": "https://isc.sans.edu",
                "rows": len(feed.get("topports", [])) + len(feed.get("subnets", [])),
                "mode": mode,
            },
            {
                "id": "kev",
                "name": "CISA KEV",
                "url": "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
                "rows": kev_meta.get("count", 0),
                "version": kev_meta.get("catalog_version"),
                "mode": "live",
            },
            {"id": "dbip", "name": "DB-IP Lite", "url": "https://db-ip.com", "rows": None, "mode": "live"},
        ],
        "feed_detail": feed.get("feeds", []),
    }


def build_kev(vulns: pl.DataFrame, now: datetime, catalog_version: str | None) -> dict:
    vulns = vulns.sort("date_added", descending=True)
    cutoff = (now - timedelta(days=30)).date()
    recent = vulns.filter(pl.col("date_added") >= cutoff)
    by_vendor = (
        recent.group_by("vendor").agg(pl.len().alias("n")).sort("n", descending=True).head(8).to_dicts()
    )
    latest = (
        vulns.head(15)
        .with_columns(pl.col("date_added").cast(pl.Utf8), pl.col("due_date").cast(pl.Utf8))
        .select("cve", "vendor", "product", "title", "date_added", "due_date", "ransomware")
        .to_dicts()
    )
    return {
        "catalog_version": catalog_version,
        "count": vulns.height,
        "added_30d": recent.height,
        "ransomware_known": int(vulns["ransomware"].sum()),
        "top_vendors_30d": by_vendor,
        "latest": latest,
    }


def update_history(path: Path, latest: dict, slot: str | None = None) -> dict:
    """Keep a series of sources per country, one point per 15 minute refresh slot.

    The list is still called "hours" for compatibility; each entry is a slot like 2026-12-12T07:30.
    This file is also the pipeline's memory.
    """
    hist = {"hours": [], "series": {}}
    if path.exists():
        try:
            hist = json.loads(path.read_text())
        except json.JSONDecodeError:
            pass
    # Older points were hourly ("2026-12-12T07"); read them as the top of the hour.
    hist["hours"] = [h if len(h) > 13 else f"{h}:00" for h in hist["hours"]]
    hour = slot or latest["generated_at"][:16]
    if hour in hist["hours"]:
        idx = hist["hours"].index(hour)
    else:
        hist["hours"].append(hour)
        idx = len(hist["hours"]) - 1
        for series in hist["series"].values():
            series.append(0)
    keys = {c["iso2"]: c["sources"] for c in latest["countries"]}
    keys["_total"] = latest["totals"]["sources"]
    keys["_africa"] = latest["totals"]["africa_sources"]
    for iso, value in keys.items():
        series = hist["series"].setdefault(iso, [0] * len(hist["hours"]))
        while len(series) < len(hist["hours"]):
            series.append(0)
        series[idx] = value
    # trim to window
    if len(hist["hours"]) > HISTORY_POINTS:
        drop = len(hist["hours"]) - HISTORY_POINTS
        hist["hours"] = hist["hours"][drop:]
        for iso in hist["series"]:
            hist["series"][iso] = hist["series"][iso][drop:]
    hist["data_mode"] = latest["data_mode"]
    return hist


# Where a visitor can read the evidence for each kind of event. Only sources the pipeline
# itself reads, so every "read source" link points at the record the event came from.
CATEGORY_SOURCE = {
    "SSH brute force": ("blocklist.de SSH list", "https://lists.blocklist.de/lists/ssh.txt"),
    "Login brute force": ("blocklist.de login list", "https://lists.blocklist.de/lists/bruteforcelogin.txt"),
    "Web attack": ("blocklist.de web attack list", "https://lists.blocklist.de/lists/apache.txt"),
    "Mail abuse": ("blocklist.de mail list", "https://lists.blocklist.de/lists/mail.txt"),
    "Compromised host": (
        "Emerging Threats compromised hosts",
        "https://rules.emergingthreats.net/blockrules/compromised-ips.txt",
    ),
    "Botnet C2": ("abuse.ch Feodo Tracker", "https://feodotracker.abuse.ch/blocklist/"),
}
TECHNIQUE = {
    "SSH brute force": "T1110",
    "Login brute force": "T1110",
    "Web attack": "T1190",
    "Mail abuse": "T1110",
    "Compromised host": "T1584",
    "Botnet C2": "T1071",
}

# Analyst facing names for each behaviour. The keys stay stable across the pipeline.
CATEGORY_LABEL = {
    "SSH brute force": "SSH brute force",
    "Login brute force": "Credential brute force",
    "Web attack": "Web application exploitation",
    "Mail abuse": "Mail server abuse",
    "Compromised host": "Compromised host activity",
    "Botnet C2": "Botnet command servers",
}
DSHIELD_BLOCK = ("SANS ISC DShield block list", "https://feeds.dshield.org/block.txt")


def _severity(score: float) -> str:
    return "critical" if score >= 85 else "high" if score >= 70 else "medium"


# How long an item may lead the board before it ages down: an alert the desk has carried for
# hours is triaged and known, so new findings take the top. A surge (the count up by half or
# more since the last refresh) counts as a new sighting and starts the clock again.
FRESH_HOURS = 2
AGE_STEP_HOURS = 2
AGE_STEP_POINTS = 5
AGE_MAX_POINTS = 35


def age_down(event: dict, before: dict | None, now: datetime) -> None:
    first = now
    if before and before.get("first_seen"):
        old, new = before.get("metric"), event.get("metric")
        surged = (
            isinstance(old, (int, float)) and isinstance(new, (int, float)) and old > 0 and new >= 1.5 * old
        )
        if not surged:
            first = datetime.fromisoformat(before["first_seen"])
    hours = max(0.0, (now - first).total_seconds() / 3600)
    steps = max(0, int((hours - FRESH_HOURS) // AGE_STEP_HOURS) + (1 if hours > FRESH_HOURS else 0))
    penalty = min(AGE_MAX_POINTS, steps * AGE_STEP_POINTS)
    event["first_seen"] = first.isoformat()
    event["hours_on_desk"] = round(hours, 1)
    if event.get("kind") == "exploited":
        # CISA-confirmed exploitation does not get less severe because the desk has carried it for
        # hours; its score already falls day by day with the date CISA added it. Ageing it by the
        # hour made the severity flip between critical, high and medium.
        return
    if penalty:
        event["score"] = round(max(40.0, event["score"] - penalty), 1)
        event["severity"] = _severity(event["score"])
        event["aged"] = True


def _fmt(n: int) -> str:
    return f"{n:,}"


Locate = Callable[[list[str], str], "dict | None"]


# Rough centres of South Africa's provinces, for pinning home findings no finer than a province.
PROVINCE_CENTRE = {
    "Gauteng": (-26.27, 28.11),
    "Western Cape": (-33.23, 21.86),
    "KwaZulu-Natal": (-28.53, 30.9),
    "Eastern Cape": (-32.3, 26.42),
    "Free State": (-28.45, 26.8),
    "Limpopo": (-23.4, 29.42),
    "Mpumalanga": (-25.57, 30.53),
    "North West": (-26.66, 25.28),
    "Northern Cape": (-29.05, 21.86),
}


def _placed(event: dict, found: dict | None) -> dict:
    """Where a finding goes on the map, and no finer than the data can honestly say.

    Abroad, IP geolocation lands on data centre towns (a cloud region is not where an attacker
    sits), so a foreign finding stays at its country. At home, South African addresses go no finer
    than the province (POPIA: an address and a suburb together can point at a person)."""
    event.update({"city": None, "region": None, "city_share": None, "precision": "country"})
    if event["global"]:
        event["precision"] = "global"
    elif found and event.get("iso2") == "ZA":
        prov = found.get("top_region") or found.get("region") or ""
        if prov in PROVINCE_CENTRE:
            lat, lng = PROVINCE_CENTRE[prov]
            event.update(
                {
                    "region": prov,
                    "lat": lat,
                    "lng": lng,
                    "precision": "province",
                    "city_share": found.get("region_share"),
                }
            )
    return event


def build_events(
    net: pl.DataFrame,
    feed: dict,
    vulns: pl.DataFrame,
    now: datetime,
    locate: Locate | None = None,
    seen: set[str] | None = None,
    prior: dict[str, dict] | None = None,
) -> dict:
    """Turn the day's data into events a visitor can click: each has a place on the globe
    (or is marked global) and a link to the public record it came from.

    The headline is chosen by severity first, then what is new (not in the last published run),
    then what was seen this cycle, then score, and it is read most critical first. No more than two of
    any kind, so one feed cannot crowd out the rest.

    With a city locator, each located event moves to the most common city behind its IPs and
    records how precise that is. IP geolocation never goes finer than a city.
    """

    def where(ips: list[str], iso2: str) -> dict | None:
        return locate(ips, iso2) if locate and ips else None

    observed = now.isoformat()
    countries = {c["iso2"]: c for c in country_summary(net).to_dicts()}
    events: list[dict] = []

    # 1. Attack waves: the biggest country and behaviour pairs in the last refresh.
    waves = (
        net.filter(pl.col("src_country") != "ZZ")
        .group_by("src_country", "finding_category")
        .agg(pl.len().alias("sources"), pl.col("count").sum().alias("attacks"))
        .sort("sources", descending=True)
        .head(10)
        .to_dicts()
    )
    top_wave = max([w["sources"] for w in waves] or [1])
    label = CATEGORY_LABEL.get
    for w in waves:
        c = countries.get(w["src_country"])
        if not c:
            continue
        cat = w["finding_category"]
        name, url = CATEGORY_SOURCE.get(cat, ("blocklist.de", "https://www.blocklist.de"))
        score = 50 + 38 * w["sources"] / top_wave
        ips = (
            net.filter((pl.col("src_country") == w["src_country"]) & (pl.col("finding_category") == cat))
            .get_column("src_ip")
            .to_list()
        )
        events.append(
            _placed(
                {
                    "id": f"wave-{w['src_country']}-{cat}".lower().replace(" ", "-"),
                    "kind": "wave",
                    "score": round(score, 1),
                    "severity": _severity(score),
                    "title": f"{label(cat, cat)}: listed addresses in {c['name']}",
                    "detail": f"{_fmt(w['sources'])} malicious IPs in {c['name']} were flagged for "
                    f"{label(cat, cat).lower()} this cycle, out of {_fmt(c['sources'])} observed "
                    "from that country.",
                    "category": cat,
                    "technique": TECHNIQUE.get(cat, ""),
                    "country": c["name"],
                    "iso2": c["iso2"],
                    "lat": c["lat"],
                    "lng": c["lng"],
                    "global": False,
                    "metric": w["sources"],
                    "source_name": name,
                    "source_url": url,
                    "observed_at": observed,
                },
                where(ips, w["src_country"]),
            )
        )

    # 2. Home: what is coming from inside South Africa, pinned on the Johannesburg sensor.
    za = net.filter(pl.col("src_country") == "ZA")
    if za.height:
        top_cat = (
            za.group_by("finding_category")
            .agg(pl.len().alias("n"))
            .sort("n", descending=True)
            .row(0, named=True)
        )
        name, url = CATEGORY_SOURCE.get(
            top_cat["finding_category"], ("blocklist.de", "https://www.blocklist.de")
        )
        za_ips = za.get_column("src_ip").to_list()
        events.append(
            _placed(
                {
                    "id": "home-za",
                    "kind": "home",
                    "score": 78.0,
                    "severity": _severity(78),
                    "title": "South African addresses on public blocklists",
                    "detail": "Leading behaviour: "
                    f"{CATEGORY_LABEL.get(top_cat['finding_category'], top_cat['finding_category']).lower()} "
                    f"({_fmt(top_cat['n'])}). These are likely compromised local hosts, candidates for "
                    "ISP and CSIRT remediation.",
                    "category": top_cat["finding_category"],
                    "technique": TECHNIQUE.get(top_cat["finding_category"], ""),
                    "country": "South Africa",
                    "iso2": "ZA",
                    "lat": JOHANNESBURG["lat"],
                    "lng": JOHANNESBURG["lng"],
                    "global": False,
                    "metric": za.height,
                    "source_name": name,
                    "source_url": url,
                    "observed_at": observed,
                },
                where(za_ips, "ZA"),
            )
        )

    # 3. The networks SANS ISC sees scanning hardest.
    # Ranges are grouped by country, so each country gets one event.
    grouped: dict[str, dict] = {}
    for s in feed.get("subnets", []):
        if s.get("country") not in countries:
            continue
        g = grouped.setdefault(s["country"], {"country": s["country"], "attacks": 0, "ranges": 0, "ips": []})
        g["ips"].append(str(s["network"]).split("/")[0])
        g["attacks"] += s["attacks"]
        g["ranges"] += 1
    subnets = sorted(grouped.values(), key=lambda g: g["attacks"], reverse=True)[:3]
    top_sub = max([s["attacks"] for s in subnets] or [1])
    for s in subnets:
        c = countries[s["country"]]
        score = 58 + 20 * s["attacks"] / top_sub
        # Activity is labelled by sector, never by the company that owns the address range.
        events.append(
            _placed(
                {
                    "id": f"subnet-{s['country']}".lower(),
                    "kind": "network",
                    "score": round(score, 1),
                    "severity": _severity(score),
                    "title": f"Busiest scanning ranges on the DShield list: {c['name']}",
                    "detail": f"SANS ISC sensors recorded {_fmt(s['attacks'])} hostile connections from "
                    f"{s['ranges']} of the most active address ranges on its block list, all in {c['name']}.",
                    "category": "Scanning",
                    "technique": "T1595",
                    "country": c["name"],
                    "iso2": c["iso2"],
                    "lat": c["lat"],
                    "lng": c["lng"],
                    "global": False,
                    "metric": s["attacks"],
                    "source_name": DSHIELD_BLOCK[0],
                    "source_url": DSHIELD_BLOCK[1],
                    "observed_at": observed,
                },
                where(s["ips"], c["iso2"]),
            )
        )

    # 4. Vulnerabilities CISA has confirmed are being exploited, newest first. These are
    # global: the flaw is attacked wherever the product runs, so they have no single place.
    recent = vulns.sort("date_added", descending=True).filter(
        pl.col("date_added") >= (now - timedelta(days=14)).date()
    )
    for v in recent.head(6).to_dicts():
        age = max(0, (now.date() - v["date_added"]).days)
        score = (95 if v["ransomware"] else 88) - 4 * age
        product = (
            v["product"]
            if v["product"].lower().startswith(v["vendor"].lower())
            else f"{v['vendor']} {v['product']}"
        )
        events.append(
            _placed(
                {
                    "id": f"kev-{v['cve']}".lower(),
                    "kind": "exploited",
                    "score": round(score, 1),
                    "severity": _severity(score),
                    "title": f"{product} under active exploitation",
                    "detail": f"{v['cve']}: {v['title']}. CISA added it on {v['date_added']} and set "
                    f"{v['due_date']} as the remediation deadline for US federal agencies."
                    + (" Linked to ransomware campaigns." if v["ransomware"] else ""),
                    "category": "Exploited vulnerability",
                    "technique": "T1190",
                    "country": None,
                    "iso2": None,
                    "lat": None,
                    "lng": None,
                    "global": True,
                    "metric": None,
                    "cve": v["cve"],
                    "source_name": "NIST National Vulnerability Database",
                    "source_url": f"https://nvd.nist.gov/vuln/detail/{v['cve']}",
                    "observed_at": f"{v['date_added']}T00:00:00+00:00",
                },
                None,
            )
        )

    def fresh(e: dict) -> int:
        age = now - datetime.fromisoformat(e["observed_at"])
        return 2 if age <= timedelta(hours=1) else 1 if age <= timedelta(days=2) else 0

    if prior is not None and seen is None:
        seen = set(prior)
    for e in events:
        e["new"] = seen is not None and e["id"] not in seen
        age_down(e, (prior or {}).get(e["id"]), now)
    sev = {"critical": 2, "high": 1, "medium": 0}
    events.sort(key=lambda e: e["score"], reverse=True)

    # South Africa first: after any critical, home findings lead the headlines.
    def home(e: dict) -> bool:
        return e.get("iso2") == "ZA" or e["kind"] == "home"

    ranked = sorted(
        events,
        key=lambda e: (
            e["severity"] == "critical",
            home(e),
            sev[e["severity"]],
            e["new"],
            fresh(e),
            e["score"],
        ),
        reverse=True,
    )
    headline: list[str] = []
    per_kind: dict[str, int] = {}
    for e in ranked:
        if per_kind.get(e["kind"], 0) >= 2:
            continue
        per_kind[e["kind"]] = per_kind.get(e["kind"], 0) + 1
        headline.append(e["id"])
        if len(headline) == 5:
            break
    # The briefing always opens with the most critical finding.
    by_id = {e["id"]: e for e in events}
    headline.sort(key=lambda i: (sev[by_id[i]["severity"]], by_id[i]["score"]), reverse=True)
    return {"generated_at": observed, "headline": headline, "events": events}
