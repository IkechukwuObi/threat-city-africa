"""CISA Known Exploited Vulnerabilities, read from CISA's own GitHub mirror (cisagov/kev-data)."""

from __future__ import annotations

from ..config import KEV_URL
from ..http import get


def parse(payload: dict) -> list[dict]:
    out = []
    for v in payload.get("vulnerabilities", []):
        out.append(
            {
                "cve": v.get("cveID"),
                "vendor": v.get("vendorProject"),
                "product": v.get("product"),
                "name": v.get("vulnerabilityName"),
                "date_added": v.get("dateAdded"),
                "due_date": v.get("dueDate"),
                "ransomware": (v.get("knownRansomwareCampaignUse") or "").lower() == "known",
                "description": v.get("shortDescription"),
                "cwes": v.get("cwes") or [],
            }
        )
    return out


def fetch() -> dict:
    payload = get(KEV_URL).json()
    return {
        "catalog_version": payload.get("catalogVersion"),
        "released": payload.get("dateReleased"),
        "records": parse(payload),
    }
