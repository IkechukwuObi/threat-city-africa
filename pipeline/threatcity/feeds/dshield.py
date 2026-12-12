"""SANS Internet Storm Center DShield feed.

Terms: free to use with attribution, no resale, at most one download an hour.
Credit: SANS Internet Storm Center, https://isc.sans.edu
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from ..config import DSHIELD_SOURCES_URLS, DSHIELD_TOPPORTS_URL
from ..http import get
from ..ipaddr import normalise_ipv4


def _rows(payload: Any) -> list[dict]:
    """The ISC API has returned both bare lists and wrapped lists over the years."""
    if isinstance(payload, list):
        return [r for r in payload if isinstance(r, dict)]
    if isinstance(payload, dict):
        for value in payload.values():
            if isinstance(value, list) and value and isinstance(value[0], dict):
                return value
    return []


def parse_sources(payload: Any) -> list[dict]:
    out = []
    for row in _rows(payload):
        ip = normalise_ipv4(row.get("ip") or row.get("source") or "")
        if not ip:
            continue
        attacks = int(row.get("attacks") or row.get("reports") or 0)
        targets = int(row.get("count") or row.get("targets") or 0)
        out.append(
            {
                "ip": ip,
                "attacks": attacks,
                "targets": targets,
                "first_seen": row.get("firstseen") or row.get("mindate"),
                "last_seen": row.get("lastseen") or row.get("maxdate"),
            }
        )
    return out


def parse_topports(payload: Any) -> list[dict]:
    out = []
    for row in _rows(payload):
        port = row.get("targetport") or row.get("port")
        if port is None:
            continue
        out.append(
            {
                "port": int(port),
                "records": int(row.get("records") or 0),
                "targets": int(row.get("targets") or 0),
                "sources": int(row.get("sources") or 0),
            }
        )
    return out


def fetch() -> dict:
    today = datetime.now(UTC).date()
    dates = {"today": today.isoformat(), "yesterday": (today - timedelta(days=1)).isoformat()}
    parsed: list[dict] = []
    tried = []
    for template in DSHIELD_SOURCES_URLS:
        url = template.format(**dates)
        resp = get(url)
        try:
            payload = resp.json()
        except ValueError:
            tried.append(f"{url}: not JSON ({resp.text[:120]!r})")
            continue
        parsed = parse_sources(payload)
        if parsed:
            print(f"DShield: {len(parsed)} sources from {url}")
            break
        tried.append(f"{url}: no rows ({str(payload)[:120]})")
    if not parsed:
        raise RuntimeError("DShield returned no usable rows. " + " | ".join(tried))
    try:
        ports = parse_topports(get(DSHIELD_TOPPORTS_URL).json())
    except (RuntimeError, ValueError):
        ports = []
    return {"sources": parsed, "topports": ports}
