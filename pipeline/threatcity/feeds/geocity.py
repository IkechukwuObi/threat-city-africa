"""DB-IP IP to City Lite (CC BY 4.0) as an MMDB file, from the @ip-location-db npm package.

Credit: IP Geolocation by DB-IP, https://db-ip.com

City level is the best IP geolocation can do, and for hosting ranges the city is where the
data centre is, not where a person sits. Events say so on screen.
"""

from __future__ import annotations

import io
import re
import tarfile
from collections import Counter
from collections.abc import Iterable
from pathlib import Path

from ..config import CACHE_DIR
from ..http import get

MMDB_NAME = "dbip-city-ipv4.mmdb"
NPM_META = "https://registry.npmjs.org/@ip-location-db/dbip-city-mmdb/latest"


def ensure_mmdb(cache_dir: Path = CACHE_DIR) -> Path:
    """Download once and cache the IPv4 city database."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = cache_dir / MMDB_NAME
    if target.exists() and target.stat().st_size > 10_000_000:
        return target
    meta = get(NPM_META).json()
    tarball = get(meta["dist"]["tarball"]).content
    with tarfile.open(fileobj=io.BytesIO(tarball), mode="r:gz") as tar:
        member = next(m for m in tar.getmembers() if m.name.endswith("ipv4.mmdb"))
        fh = tar.extractfile(member)
        assert fh is not None
        target.write_bytes(fh.read())
    (cache_dir / "dbip-city-version.txt").write_text(meta.get("version", "unknown"))
    return target


def _clean(name: str) -> str:
    """'Centurion (Highveld)' -> 'Centurion'."""
    return re.sub(r"\s*\(.*?\)\s*", " ", name).strip()


class CityLocator:
    """Finds the most common city behind a set of IP addresses."""

    def __init__(self, path: Path):
        import maxminddb

        self._db = maxminddb.open_database(str(path))

    def lookup(self, ip: str) -> dict | None:
        try:
            rec = self._db.get(ip)
        except ValueError:
            return None
        if not isinstance(rec, dict) or not rec.get("city"):
            return None
        return rec

    def locate(self, ips: Iterable[str], country: str | None = None) -> dict | None:
        found: list[tuple[str, str, float, float]] = []
        total = 0
        for ip in ips:
            total += 1
            rec = self.lookup(ip)
            if not rec or (country and rec.get("country_code") != country):
                continue
            found.append(
                (
                    _clean(str(rec["city"])),
                    str(rec.get("state1") or ""),
                    round(float(rec["latitude"]), 4),
                    round(float(rec["longitude"]), 4),
                )
            )
        if not found:
            return None
        (city, region, lat, lng), n = Counter(found).most_common(1)[0]
        top_region, rn = (
            Counter(f[1] for f in found if f[1]).most_common(1)[0] if any(f[1] for f in found) else ("", 0)
        )
        return {
            "city": city,
            "region": region,
            "top_region": top_region,
            "region_share": round(rn / max(total, 1), 3),
            "lat": lat,
            "lng": lng,
            "city_share": round(n / max(total, 1), 3),
            "precision": "city",
        }


def open_locator(cache_dir: Path = CACHE_DIR) -> CityLocator | None:
    """The locator, or None if the database or its reader is unavailable (events fall back to country)."""
    try:
        return CityLocator(ensure_mmdb(cache_dir))
    except Exception as exc:  # noqa: BLE001 - city level is an enhancement, never a failure
        print(f"City geolocation unavailable, using country level: {exc}")
        return None
