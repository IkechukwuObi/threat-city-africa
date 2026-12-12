"""SANS Internet Storm Center DShield feed: top attacked ports and top attacking networks.

The address level API now hides source addresses, so per address data comes from the open
blocklists (see blocklists.py) and DShield supplies ports and the top 20 networks.

Terms: free to use with attribution, no resale, at most one download an hour.
Credit: SANS Internet Storm Center, https://isc.sans.edu
"""

from __future__ import annotations

from typing import Any

from ..config import DSHIELD_TOPPORTS_URL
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


def fetch_topports() -> list[dict]:
    try:
        return parse_topports(get(DSHIELD_TOPPORTS_URL, retries=2).json())
    except (RuntimeError, ValueError):
        return []


BLOCK_URL = "https://feeds.dshield.org/block.txt"


def parse_block(text: str) -> list[dict]:
    """DShield's top 20 attacking /24 networks over the last three days."""
    out = []
    for line in text.splitlines():
        if not line.strip() or line.startswith("#") or line.lower().startswith("start"):
            continue
        cols = line.split("\t")
        if len(cols) < 4:
            continue
        start = normalise_ipv4(cols[0])
        if not start:
            continue
        try:
            attacks = int(cols[3])
        except ValueError:
            continue
        out.append(
            {
                "network": f"{start}/{cols[2].strip()}",
                "start": start,
                "attacks": attacks,
                "name": cols[4].strip() if len(cols) > 4 else "",
                "country": cols[5].strip().upper() if len(cols) > 5 else "",
            }
        )
    return out


def fetch_block() -> list[dict]:
    try:
        return parse_block(get(BLOCK_URL, retries=2).text)
    except RuntimeError:
        return []
