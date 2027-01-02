"""Write each refresh to the warehouse: Supabase Postgres on the free tier, through its REST API.

python -m threatcity.warehouse ../web/public/data

Needs SUPABASE_URL and SUPABASE_SERVICE_KEY (a GitHub secret the owner set; never printed). With
no key the step says so and does nothing, so the pipeline runs the same without a warehouse.

Each refresh writes:
- pipeline_runs: one row, with the quality verdict and the commit it ran
- sources: every feed and outlet, once (upserted by name)
- events: each finding once by its key, first and last seen kept, with Mandla's verdict and checks
- event_snapshots: each finding's severity, score and count this refresh, for trends
- country_activity: Africa plus the 30 busiest countries this refresh
- news_items: each story once by its key
- quality_results: every data test, every freshness check and Mandla's verdict on each finding
Then prune_history() keeps the free tier small (90 days per refresh, 60 days of checks).
"""

from __future__ import annotations

import json
import os
import sys
from datetime import UTC, datetime
from pathlib import Path

import requests

UA = "threat-city-pipeline/0.1 (portfolio research project)"
TOP_COUNTRIES = 30


def _load(path: Path):
    try:
        return json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return None


class Rest:
    """A thin PostgREST client. The key goes in headers only, never in a URL or a log line."""

    def __init__(self, url: str, key: str, session: requests.Session | None = None) -> None:
        self.base = url.rstrip("/") + "/rest/v1"
        self.s = session or requests.Session()
        self.s.headers.update({"apikey": key, "User-Agent": UA, "Content-Type": "application/json"})
        if key.startswith("eyJ"):  # legacy service_role JWT
            self.s.headers["Authorization"] = f"Bearer {key}"

    def _go(self, method: str, path: str, *, params=None, body=None, prefer: str = "") -> list:
        r = self.s.request(
            method,
            f"{self.base}/{path}",
            params=params,
            data=json.dumps(body, default=str) if body is not None else None,
            headers={"Prefer": prefer} if prefer else None,
            timeout=30,
        )
        if r.status_code >= 400:
            raise RuntimeError(f"{method} {path}: {r.status_code} {r.text[:300]}")
        return r.json() if r.content else []

    def insert(self, table: str, rows, returning: bool = False) -> list:
        if not rows:
            return []
        return self._go(
            "POST", table, body=rows, prefer="return=representation" if returning else "return=minimal"
        )

    def upsert(self, table: str, rows: list[dict], on: str, returning: bool = False) -> list:
        if not rows:
            return []
        prefer = "resolution=merge-duplicates," + ("return=representation" if returning else "return=minimal")
        return self._go("POST", table, params={"on_conflict": on}, body=rows, prefer=prefer)

    def update(self, table: str, match: dict, body: dict) -> None:
        self._go(
            "PATCH",
            table,
            params={k: f"eq.{v}" for k, v in match.items()},
            body=body,
            prefer="return=minimal",
        )

    def rpc(self, fn: str) -> None:
        self._go("POST", f"rpc/{fn}", body={})


def _sources(latest: dict, events: list[dict], stories: list[dict]) -> list[dict]:
    rows: dict[str, dict] = {}
    for f in latest.get("feeds", []):
        rows[f["name"]] = {"name": f["name"], "kind": "feed", "base_url": f.get("url"), "confidence": "high"}
    for e in events:
        n = e.get("source_name")
        if n and n not in rows:
            kind = "advisory" if e.get("kind") == "exploited" else "feed"
            rows[n] = {"name": n, "kind": kind, "base_url": e.get("source_url"), "confidence": "high"}
    for s in stories:
        n = s.get("outlet")
        if n and n not in rows:
            conf = s.get("sa_confidence") if s.get("sa_confidence") in ("high", "medium", "low") else "medium"
            rows[n] = {
                "name": n,
                "kind": "official" if s.get("official") else "news",
                "base_url": None,
                "confidence": conf,
            }
    return list(rows.values())


def build_rows(data_dir: Path, now: datetime) -> dict:
    """Everything this refresh writes, before any run id exists. Pure, so it can be tested offline."""
    latest = _load(data_dir / "latest.json") or {}
    events = _load(data_dir / "events.json") or {}
    news = _load(data_dir / "news.json") or {}
    quality = _load(data_dir / "quality.json") or {}
    skeptic = _load(data_dir / "skeptic.json") or {}
    desk_ai = _load(data_dir / "desk_ai.json") or {}
    evs, stories = events.get("events", []), news.get("items", [])
    held = {h["id"]: h for h in events.get("held", [])}
    verdicts = {v["id"]: v for v in skeptic.get("verdicts", [])}

    def ev_row(e: dict, verdict: str) -> dict:
        v = verdicts.get(e["id"], {})
        za = e.get("iso2") == "ZA"
        return {
            "event_key": e["id"],
            "title": e.get("title"),
            "severity": e.get("severity"),
            "technique": e.get("technique") or None,
            "organisation": e.get("organisation"),
            "sector": e.get("sector"),
            "country": e.get("country"),
            "province": e.get("region") if za else None,
            "city": e.get("city"),
            "origin_country": e.get("country"),
            "lat": e.get("lat"),
            "lon": e.get("lng"),
            "source_url": e.get("source_url"),
            "ai_powered": bool(e.get("ai_powered")),
            "published_at": e.get("observed_at"),
            "first_seen": e.get("first_seen") or e.get("observed_at"),
            "last_seen": now.isoformat(),
            "kind": e.get("kind"),
            "category": e.get("category"),
            "score": e.get("score"),
            "metric": e.get("metric"),
            "verdict": verdict,
            "checks": v.get("checks"),
            "_source": e.get("source_name"),
        }

    stats = desk_ai.get("stats") if isinstance(desk_ai.get("stats"), dict) else {}
    run = {
        "started_at": latest.get("generated_at") or now.isoformat(),
        "status": "running",
        "events_ingested": len(evs) + len(held),
        "events_new": sum(1 for e in evs if e.get("new")),
        "ai_lines_written": int(stats.get("written") or stats.get("passed") or 0),
        "git_sha": os.environ.get("GITHUB_SHA"),
        "github_run_id": os.environ.get("GITHUB_RUN_ID"),
        "data_mode": latest.get("data_mode"),
        "quality_passed": quality.get("passed"),
        "notes": ("stale: " + ", ".join(quality["stale"])) if quality.get("stale") else None,
    }
    event_rows = [ev_row(e, (e.get("checks") or {}).get("verdict") or "pass") for e in evs]
    # Held findings are stored with their verdict, so the record shows what Mandla stopped.
    raw = {e["id"] for e in evs}
    for hid, h in held.items():
        if hid not in raw and hid in verdicts:
            event_rows.append({**ev_row({"id": hid, "title": h.get("title")}, "held"), "severity": None})
    countries = latest.get("countries", [])
    keep = {c["iso2"] for c in countries if c.get("continent") == "Africa"}
    keep |= {
        c["iso2"] for c in sorted(countries, key=lambda c: c.get("sources", 0), reverse=True)[:TOP_COUNTRIES]
    }
    country_rows = [
        {
            "iso2": c["iso2"],
            "country": c.get("name"),
            "continent": c.get("continent"),
            "sources": c.get("sources"),
            "attacks": c.get("attacks"),
        }
        for c in countries
        if c["iso2"] in keep
    ]
    news_rows = [
        {
            "item_key": s["id"],
            "outlet": s.get("outlet"),
            "title": s.get("title"),
            "url": s.get("url"),
            "topic": s.get("topic"),
            "south_africa": s.get("sa"),
            "ai_powered": bool(s.get("ai_powered")),
            "verdict": "pass",
            "published_at": s.get("published"),
            "last_seen": now.isoformat(),
            "_source": s.get("outlet"),
        }
        for s in stories
        if s.get("id") and s.get("url")
    ]
    checks = [
        {
            "check_name": r["check"],
            "passed": r["passed"],
            "failing_rows": r.get("failing_rows", 0),
            "detail": r.get("detail"),
        }
        for r in quality.get("results", [])
    ]
    checks += [
        {
            "check_name": f"buza: {v['id']}",
            "passed": v["verdict"] == "pass",
            "failing_rows": len(v.get("failed", [])),
            "detail": v["verdict"] + (": " + ", ".join(v["failed"]) if v.get("failed") else ""),
        }
        for v in skeptic.get("verdicts", [])
    ]
    return {
        "run": run,
        "sources": _sources(latest, evs, stories),
        "events": event_rows,
        "countries": country_rows,
        "news": news_rows,
        "checks": checks,
    }


def write(db: Rest, rows: dict, ok: bool) -> int:
    run_id = db.insert("pipeline_runs", [rows["run"]], returning=True)[0]["id"]
    try:
        ids = {s["name"]: s["id"] for s in db.upsert("sources", rows["sources"], "name", returning=True)}

        def strip(r: dict) -> dict:
            out = {k: v for k, v in r.items() if not k.startswith("_")}
            out["source_id"] = ids.get(r.get("_source"))
            return out

        evs = [{**strip(e), "run_id": run_id} for e in rows["events"]]
        db.upsert("events", evs, "event_key")
        db.insert(
            "event_snapshots",
            [
                {
                    "run_id": run_id,
                    "event_key": e["event_key"],
                    "severity": e["severity"],
                    "score": e["score"],
                    "metric": e["metric"],
                    "verdict": e["verdict"],
                }
                for e in rows["events"]
            ],
        )
        db.insert("country_activity", [{**c, "run_id": run_id} for c in rows["countries"]])
        db.upsert("news_items", [strip(n) for n in rows["news"]], "item_key")
        db.insert("quality_results", [{**c, "run_id": run_id} for c in rows["checks"]])
        db.rpc("prune_history")
        status = "success" if ok else "failed"
        db.update(
            "pipeline_runs", {"id": run_id}, {"status": status, "finished_at": datetime.now(UTC).isoformat()}
        )
    except Exception:
        db.update(
            "pipeline_runs",
            {"id": run_id},
            {"status": "failed", "finished_at": datetime.now(UTC).isoformat()},
        )
        raise
    return run_id


# What the site reads at runtime from the warehouse, so a refresh needs no redeploy. The audio
# manifest travels with them, so new lines find their clips.
SITE_FILES = [
    "latest.json",
    "events.json",
    "kev.json",
    "history.json",
    "soc.json",
    "desk.json",
    "desk_ai.json",
    "news.json",
    "ops.json",
    "quality.json",
    "skeptic.json",
    "writeups.json",
    "feedback.json",
    "scoreboard.json",
    "changes.json",
    "sources.json",
]


def publish_site(db: Rest, data_dir: Path, audio_manifest: Path | None) -> int:
    rows = []
    for name in SITE_FILES:
        body = _load(data_dir / name)
        if body is not None:
            stamp = body.get("generated_at") if isinstance(body, dict) else None
            rows.append({"name": name, "body": body, "generated_at": stamp})
    if audio_manifest and (m := _load(audio_manifest)) is not None:
        rows.append({"name": "audio_manifest.json", "body": m, "generated_at": None})
    for r in rows:  # one at a time keeps each request small
        db.upsert("site_files", [{**r, "updated_at": datetime.now(UTC).isoformat()}], "name")
    return len(rows)


def pull(db: Rest, data_dir: Path, audio_manifest: Path | None) -> int:
    """Start a refresh from the warehouse copy when it is newer than the repo copy: between the
    hourly repo commits the warehouse holds the state (cases, history, desk memory)."""
    got = db._go("GET", "site_files", params={"select": "name,body"})
    files = {r["name"]: r["body"] for r in got}
    repo = (_load(data_dir / "latest.json") or {}).get("generated_at") or ""
    wh = (files.get("latest.json") or {}).get("generated_at") or ""
    if not wh or wh <= repo:
        print(f"warehouse: repo copy is current ({repo or 'none'}), nothing pulled")
        return 0
    n = 0
    for name, body in files.items():
        if name == "audio_manifest.json":
            if audio_manifest:
                audio_manifest.write_text(json.dumps(body, separators=(",", ":")))
                n += 1
        elif name in SITE_FILES:
            (data_dir / name).write_text(json.dumps(body, separators=(",", ":"), default=str))
            n += 1
    print(f"warehouse: pulled {n} files from the refresh at {wh} (repo had {repo or 'none'})")
    return n


def main() -> None:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    data_dir = Path(args[0]) if args else Path("../web/public/data")
    manifest = Path(args[1]) if len(args) > 1 else None
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    if not url or not key:
        print("warehouse: no SUPABASE_SERVICE_KEY secret yet, so nothing is written this refresh")
        return
    if "--pull" in sys.argv:
        pull(Rest(url, key), data_dir, manifest)
        return
    rows = build_rows(data_dir, datetime.now(UTC))
    ok = (
        os.environ.get("QUALITY_OUTCOME", "success") == "success"
        and rows["run"]["quality_passed"] is not False
    )
    db = Rest(url, key)
    run_id = write(db, rows, ok)
    if ok:
        print(f"warehouse: {publish_site(db, data_dir, manifest)} files published for the site")
    print(
        f"warehouse: run {run_id} written, {len(rows['events'])} findings, "
        f"{len(rows['countries'])} countries, {len(rows['news'])} stories, {len(rows['checks'])} checks"
    )


if __name__ == "__main__":
    main()
