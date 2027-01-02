"""abuse.ch URLhaus and ThreatFox. SWITCHED OFF: waiting on the owner's free abuse.ch account.

Since 30 June 2025 abuse.ch asks every API caller for an Auth-Key from a free account. When the owner
opens one, the key goes in the ABUSECH_AUTH_KEY secret (never in the repo) and ENABLED turns on.
Until then fetch() returns an "off" status and the desk lists these sources as planned.

Credit when on: abuse.ch URLhaus and ThreatFox, https://abuse.ch (terms: https://abuse.ch/terms-of-use/).
"""

from __future__ import annotations

import os

ENABLED = False
URLHAUS_RECENT = "https://urlhaus-api.abuse.ch/v1/urls/recent/limit/1000/"
THREATFOX = "https://threatfox-api.abuse.ch/api/v1/"


def parse_urlhaus(payload: dict) -> list[dict]:
    """Malware URLs, keeping the host and the threat tag; South African hosts are marked."""
    out = []
    for u in payload.get("urls") or []:
        host = (u.get("host") or "").lower()
        out.append(
            {
                "url": u.get("url"),
                "host": host,
                "threat": u.get("threat"),
                "tags": u.get("tags") or [],
                "status": u.get("url_status"),
                "added": u.get("date_added"),
                "za": host.endswith(".za"),
                "ref": u.get("urlhaus_reference"),
            }
        )
    return out


def parse_threatfox(payload: dict) -> list[dict]:
    return [
        {
            "ioc": i.get("ioc"),
            "type": i.get("ioc_type"),
            "malware": i.get("malware_printable"),
            "confidence": i.get("confidence_level"),
            "first_seen": i.get("first_seen"),
        }
        for i in payload.get("data") or []
        if isinstance(i, dict)
    ]


def fetch() -> dict:
    key = os.environ.get("ABUSECH_AUTH_KEY")
    if not ENABLED or not key:
        return {
            "mode": "off",
            "why": "waiting on a free abuse.ch account and its Auth-Key",
            "urlhaus": [],
            "threatfox": [],
        }
    from ..http import get  # noqa: F401 - imported only when switched on

    raise NotImplementedError("Switch on after the key exists; wire the POST calls with the Auth-Key header.")
