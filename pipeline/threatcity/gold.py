"""Gold layer: turn silver tables into the small JSON files the 3D view reads."""

from __future__ import annotations

import json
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
    }
    categories = [
        {**row, "technique": technique.get(row["category"], "")}
        for row in net.group_by("finding_category")
        .agg(pl.len().alias("sources"))
        .sort("sources", descending=True)
        .rename({"finding_category": "category"})
        .to_dicts()
    ]
    arcs = [
        {
            "iso2": r["iso2"],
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


def update_history(path: Path, latest: dict) -> dict:
    """Keep a series of sources per country, one point per 30 minute refresh.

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
    hour = latest["generated_at"][:16]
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
