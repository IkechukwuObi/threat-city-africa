"""DB-IP IP to Country Lite (CC BY 4.0), fetched from the @ip-location-db npm package.

Credit: IP Geolocation by DB-IP, https://db-ip.com
"""

from __future__ import annotations

import io
import tarfile
from pathlib import Path

from ..config import CACHE_DIR, DBIP_NPM_META
from ..http import get

CSV_NAME = "dbip-country-ipv4-num.csv"


def ensure_csv(cache_dir: Path = CACHE_DIR) -> Path:
    """Download once and cache. Returns a CSV of start_int,end_int,iso2."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = cache_dir / CSV_NAME
    if target.exists() and target.stat().st_size > 1_000_000:
        return target
    meta = get(DBIP_NPM_META).json()
    tarball = get(meta["dist"]["tarball"]).content
    with tarfile.open(fileobj=io.BytesIO(tarball), mode="r:gz") as tar:
        member = tar.getmember(f"package/{CSV_NAME}")
        fh = tar.extractfile(member)
        assert fh is not None
        target.write_bytes(fh.read())
    (cache_dir / "dbip-version.txt").write_text(meta.get("version", "unknown"))
    return target
