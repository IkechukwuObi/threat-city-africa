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

DSHIELD_TOPPORTS_URL = "https://isc.sans.edu/api/topports/records/20?json"
KEV_URL = "https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json"
DBIP_NPM_META = "https://registry.npmjs.org/@ip-location-db/dbip-country/latest"

# Feeds that allow it refresh every 15 minutes. DShield stays hourly (see below).
REFRESH_MINUTES = 15
HISTORY_HOURS = 24 * 30
# Points kept in history.json: one per refresh, 30 days.
HISTORY_POINTS = HISTORY_HOURS * 60 // REFRESH_MINUTES
# SANS ISC asks for at most one download an hour, so DShield is reused between refreshes.
DSHIELD_MIN_AGE_MINUTES = 55
TOP_ARCS = 40
