"""Shared settings and paths."""

from __future__ import annotations

from pathlib import Path

PIPELINE_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = PIPELINE_DIR.parent
REFERENCE_DIR = PIPELINE_DIR / "reference"
CACHE_DIR = PIPELINE_DIR / ".cache"
LAKE_DIR = PIPELINE_DIR / "lake"
WEB_DATA_DIR = REPO_DIR / "web" / "public" / "data"

# Our viewpoint: a sensor in Johannesburg, the heart of Threat City.
JOHANNESBURG = {"name": "Johannesburg", "lat": -26.2041, "lng": 28.0473}

USER_AGENT = "threat-city-pipeline/0.1 (portfolio research project)"
HTTP_TIMEOUT = 60

# Tried in order. The day's list fills up during the day, so yesterday is the fallback.
DSHIELD_SOURCES_URLS = [
    "https://isc.sans.edu/api/sources/attacks/1000/{today}?json",
    "https://isc.sans.edu/api/sources/attacks/1000/{yesterday}?json",
    "https://isc.sans.edu/api/topips/records/1000/{yesterday}?json",
]
DSHIELD_TOPPORTS_URL = "https://isc.sans.edu/api/topports/records/20?json"
KEV_URL = "https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json"
DBIP_NPM_META = "https://registry.npmjs.org/@ip-location-db/dbip-country/latest"

HISTORY_HOURS = 24 * 30
TOP_ARCS = 40
