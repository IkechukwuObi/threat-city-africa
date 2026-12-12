"""Offline sample of a DShield style source list, for local development without internet.

It draws random addresses from real DB-IP country ranges, weighted to look like a typical
day of internet scanning. Everything it produces is marked data_mode=sample, and the UI says so.
"""

from __future__ import annotations

import random
from pathlib import Path

import duckdb

from ..ipaddr import int_to_ipv4

CATEGORIES = [
    ("SSH brute force", "T1110"),
    ("Login brute force", "T1110"),
    ("Web attack", "T1190"),
    ("Mail abuse", "T1110"),
    ("Compromised host", "T1584"),
]

WEIGHTS = {
    "CN": 18,
    "US": 16,
    "NL": 7,
    "RU": 7,
    "DE": 5,
    "IN": 5,
    "BR": 4,
    "VN": 4,
    "GB": 3,
    "SG": 3,
    "KR": 3,
    "FR": 3,
    "HK": 2,
    "TW": 2,
    "ID": 2,
    "BG": 2,
    "UA": 2,
    "TR": 1.5,
    "ZA": 2.5,
    "NG": 1.5,
    "EG": 1.2,
    "KE": 0.8,
    "MA": 0.8,
    "TZ": 0.4,
    "GH": 0.5,
    "DZ": 0.5,
    "TN": 0.4,
    "ET": 0.3,
    "UG": 0.3,
    "CI": 0.3,
    "SN": 0.2,
    "AO": 0.2,
    "ZW": 0.2,
    "MZ": 0.2,
    "IR": 1.5,
    "PK": 1,
    "TH": 1,
    "MX": 1,
    "AR": 0.8,
    "JP": 1,
    "CA": 1,
    "SE": 0.6,
    "PL": 0.8,
}


def generate(geo_csv: Path, seed: int, n: int = 1000) -> dict:
    rng = random.Random(seed)
    con = duckdb.connect()
    ranges = con.execute(
        "SELECT column0, column1, column2 FROM read_csv(?, header=false) WHERE column2 IN "
        f"({','.join('?' * len(WEIGHTS))})",
        [str(geo_csv), *WEIGHTS.keys()],
    ).fetchall()
    by_country: dict[str, list[tuple[int, int]]] = {}
    for start, end, iso in ranges:
        by_country.setdefault(iso, []).append((int(start), int(end)))
    countries = [c for c in WEIGHTS if c in by_country]
    weights = [WEIGHTS[c] for c in countries]
    sources = []
    seen = set()
    while len(sources) < n:
        iso = rng.choices(countries, weights)[0]
        start, end = rng.choice(by_country[iso])
        ip = int_to_ipv4(rng.randint(start, end))
        if ip in seen:
            continue
        seen.add(ip)
        cat, tech = rng.choices(CATEGORIES, [5, 2, 4, 6, 1])[0]
        sources.append(
            {
                "ip": ip,
                "attacks": rng.choices([1, 2, 3, 4], [70, 20, 7, 3])[0],
                "targets": 0,
                "category": cat,
                "categories": cat,
                "techniques": tech,
                "feed": "sample",
                "first_seen": None,
                "last_seen": None,
            }
        )
    ports = [
        {
            "port": p,
            "records": int(rng.uniform(2e4, 4e5)),
            "targets": 0,
            "sources": int(rng.uniform(500, 9000)),
        }
        for p in (22, 23, 80, 443, 445, 3389, 8080, 5555, 6379, 2323, 8443, 1433, 3306, 5900, 9200)
    ]
    return {
        "sources": sources,
        "topports": ports,
        "subnets": [],
        "feeds": [{"id": "sample", "category": "all", "rows": n, "via": "offline sample"}],
    }
