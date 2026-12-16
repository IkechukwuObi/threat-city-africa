"""The Johannesburg honeypot. SWITCHED OFF: waiting on the owner's free tier cloud VM.

A low interaction sensor (for example Cowrie for SSH and Telnet) on a free cloud VM in a Johannesburg
region logs who probes it. The VM publishes a summary file (counts per source address, port and
login attempts, no payloads) to a URL in the HONEYPOT_SUMMARY_URL secret. Setup steps: docs/honeypot.md.
Until then fetch() returns an "off" status and the desk lists the honeypot as planned.
"""

from __future__ import annotations

import os

ENABLED = False


def parse(summary: dict) -> list[dict]:
    """Rows of address, port and attempts from the sensor's summary file."""
    rows = []
    for r in summary.get("sources") or []:
        if not isinstance(r, dict) or not r.get("ip"):
            continue
        rows.append(
            {
                "ip": r["ip"],
                "port": int(r.get("port") or 0),
                "attempts": int(r.get("attempts") or 0),
                "first_seen": r.get("first_seen"),
                "last_seen": r.get("last_seen"),
                "sensor": "Johannesburg",
            }
        )
    return rows


def fetch() -> dict:
    url = os.environ.get("HONEYPOT_SUMMARY_URL")
    if not ENABLED or not url:
        return {"mode": "off", "why": "waiting on a free tier cloud VM in a Johannesburg region", "rows": []}
    raise NotImplementedError("Switch on after the VM publishes its summary file.")
