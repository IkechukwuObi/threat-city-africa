"""Run one pass of the pipeline.

python -m threatcity.run --mode live     # fetch real feeds (GitHub Actions, every 15 minutes)
python -m threatcity.run --mode sample   # offline: KEV from cache if present, sample sources
"""

from __future__ import annotations

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path

import polars as pl

from . import analyst, breaches, changes, desk, gold, lindela, skeptic, soc, verify
from .config import CACHE_DIR, DSHIELD_MIN_AGE_MINUTES, LAKE_DIR, REFRESH_MINUTES, WEB_DATA_DIR
from .feeds import blocklists, dshield, geocity, geoip, kev, news, sample
from .lake import Lake


def _kev(mode: str) -> dict:
    cache = CACHE_DIR / "kev.json"
    if mode == "live" or not cache.exists():
        data = kev.fetch()
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(data))
        return data
    return json.loads(cache.read_text())


def _dshield(now: datetime) -> dict:
    """Top ports and networks from DShield, fetched at most once an hour as SANS ISC asks."""
    cache = CACHE_DIR / "dshield.json"
    if cache.exists():
        try:
            cached = json.loads(cache.read_text())
            age = now - datetime.fromisoformat(cached["fetched_at"])
            if age.total_seconds() < DSHIELD_MIN_AGE_MINUTES * 60:
                return cached
        except (KeyError, ValueError, json.JSONDecodeError):
            pass
    data = {
        "fetched_at": now.isoformat(),
        "topports": dshield.fetch_topports(),
        "subnets": dshield.fetch_block(),
    }
    if data["topports"] or data["subnets"]:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(data))
    return data


def _previous_events(path: Path) -> dict[str, dict] | None:
    """Events from the last published run by id (when each was first seen and its count), so new
    items lead the headlines and items the desk has carried for hours age down."""
    try:
        return {
            e["id"]: {"first_seen": e.get("first_seen") or e.get("observed_at"), "metric": e.get("metric")}
            for e in json.loads(path.read_text())["events"]
        }
    except (OSError, KeyError, TypeError, json.JSONDecodeError):
        return None


def _read_events(path: Path) -> list[dict]:
    try:
        return json.loads(path.read_text())["events"]
    except (OSError, KeyError, TypeError, json.JSONDecodeError):
        return []


def _news(mode: str, out: Path, now: datetime) -> dict:
    """Lerato's stories. When no feed answers, keep the last set rather than go blank."""
    prev = {"fetched_at": None, "items": [], "feeds": []}
    try:
        prev = json.loads(out.read_text())
    except (OSError, json.JSONDecodeError):
        pass
    if mode != "live":
        return prev
    got = news.fetch(now)
    for f in got["feeds"]:
        print(f"  news {f['outlet']}: {'ok ' + str(f['items']) if f['ok'] else 'failed ' + f['error']}")
    if not got["items"]:
        got["items"] = [
            n
            for n in prev.get("items", [])
            if (now - datetime.fromisoformat(n["published"])).total_seconds() < news.KEEP_HOURS * 3600
        ]
        got["stale"] = True
    return got


def _slot(t: datetime) -> datetime:
    """Round down to the refresh slot (every 15 minutes). Used for lake partitions and history only."""
    return t.replace(minute=t.minute - t.minute % REFRESH_MINUTES, second=0, microsecond=0)


def run(
    mode: str, out_dir: Path = WEB_DATA_DIR, lake_dir: Path = LAKE_DIR, now: datetime | None = None
) -> dict:
    # Stamp what the visitor reads with the real time of this run; partitions use the slot.
    real = (now or datetime.now(UTC)).replace(microsecond=0)
    now = _slot(real)
    geo_csv = geoip.ensure_csv()
    lake = Lake(lake_dir, geo_csv)

    if mode == "live":
        feed = blocklists.fetch()
        ds = _dshield(datetime.now(UTC))
        feed["topports"] = ds["topports"]
        feed["subnets"] = ds["subnets"]
    else:
        feed = sample.generate(geo_csv, seed=int(now.strftime("%Y%m%d%H")))
    kev_data = _kev(mode)

    b_src = lake.write_bronze("attack_sources", feed["sources"], now, mode)
    lake.write_bronze("dshield_subnets", feed["subnets"], now, mode)
    lake.write_bronze("dshield_ports", feed["topports"], now, mode)
    b_kev = lake.write_bronze("cisa_kev", kev_data["records"], now, "live")

    net = lake.build_network_activity(b_src)
    vulns = lake.build_vulnerability_findings(b_kev)
    lake.write_silver("network_activity", net, now)
    lake.write_silver("vulnerability_finding", vulns, now)

    countries = gold.country_summary(net)
    lake.write_gold("country_sources", countries.with_columns(pl.lit(now).alias("hour")))

    kev_out = gold.build_kev(vulns, now, kev_data.get("catalog_version"))
    latest = gold.build_latest(
        net,
        feed,
        real,
        mode,
        lake.counts(),
        {"count": kev_out["count"], "catalog_version": kev_out["catalog_version"]},
    )

    out_dir.mkdir(parents=True, exist_ok=True)
    hist = gold.update_history(out_dir / "history.json", latest, now.isoformat()[:16])
    prior = _previous_events(out_dir / "events.json")
    before_events = _read_events(out_dir / "events.json")
    (out_dir / "latest.json").write_text(json.dumps(latest, separators=(",", ":"), default=str))
    (out_dir / "kev.json").write_text(json.dumps(kev_out, separators=(",", ":"), default=str))
    # City level only for live data: sample IPs are synthetic, so a city would mean nothing.
    locator = geocity.open_locator() if mode == "live" else None
    events = gold.build_events(net, feed, vulns, real, locator.locate if locator else None, prior=prior)
    # Mandla challenges every finding before anything is built on it: held findings leave the board.
    probe = skeptic.http_probe() if mode == "live" else None
    doubts = skeptic.review(events, net, feed, vulns, real, probe)
    # The SOC desk: analyst agents write an analysis per event, then the agent chain logs its
    # work and moves cases along.
    analyst.analyse(events, net, hist, real)
    stories = _news(mode, out_dir / "news.json", real)
    story_doubts = skeptic.review_news(stories, real, news.KEEP_HOURS)
    skeptic.write(out_dir / "skeptic.json", doubts, story_doubts)
    # Breach headlines become findings, so a reported breach opens a case, not only a ticker line.
    pool = stories.pop("pool", None) or stories["items"]
    found = breaches.build(pool, real)
    events["events"] = [e for e in events["events"] if e.get("kind") != "breach"] + found
    events["events"].sort(key=lambda e: e["score"], reverse=True)
    lead = [e["id"] for e in found if e.get("iso2") == "ZA"][:2]
    events["headline"] = lead + [i for i in events.get("headline", []) if i not in lead]
    print(f"Lerato: {len(found)} breach findings from {len(pool)} stories")
    c = doubts["counts"]
    print(f"Mandla: {c['passed']} passed, {c['capped']} capped at high, {c['held']} held")
    soc_out = soc.build(
        out_dir / "soc.json", events, net, vulns, hist, latest, real, stories["items"], soc.load_decisions()
    )
    # The 24/7 desk: the running order the site loops, with every line tied to its evidence.
    on_air = desk.build(events, stories["items"], soc_out, real)
    verify.run(on_air, events, stories["items"], soc_out, real)
    desk.write(out_dir / "desk.json", on_air)
    (out_dir / "news.json").write_text(json.dumps(stories, separators=(",", ":")))
    (out_dir / "events.json").write_text(json.dumps(events, separators=(",", ":"), default=str))
    (out_dir / "history.json").write_text(json.dumps(hist, separators=(",", ":")))
    changes.update(out_dir / "changes.json", before_events, events["events"], real.isoformat())
    # Tumelo, the pipeline health analyst: every source and the refresh itself, after the files land.
    lindela.run(out_dir, real)
    return latest


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", choices=["live", "sample"], default="sample")
    args = parser.parse_args()
    latest = run(args.mode)
    t = latest["totals"]
    print(
        f"[{latest['data_mode']}] {t['sources']} sources, {t['countries']} countries, "
        f"Africa {t['africa_sources']}, South Africa {t['za_sources']}, layers {latest['layers']}"
    )


if __name__ == "__main__":
    main()
