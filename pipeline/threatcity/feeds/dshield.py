"""SANS Internet Storm Center DShield feed.

Terms: free to use with attribution, no resale, at most one download an hour.
Credit: SANS Internet Storm Center, https://isc.sans.edu
"""

from __future__ import annotations

from typing import Any

from ..config import DSHIELD_SOURCES_URL, DSHIELD_TOPPORTS_URL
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
    resp = get(DSHIELD_SOURCES_URL)
    try:
        sources = resp.json()
    except ValueError as exc:
        raise RuntimeError(f"DShield did not return JSON: {resp.text[:300]!r}") from exc
    parsed = parse_sources(sources)
    if not parsed:
        shape = type(sources).__name__
        sample = str(sources)[:400]
        raise RuntimeError(f"DShield returned no usable rows (shape {shape}): {sample}")
    try:
        ports = get(DSHIELD_TOPPORTS_URL).json()
    except RuntimeError:
        ports = []
    return {"sources": parsed, "topports": parse_topports(ports)}
