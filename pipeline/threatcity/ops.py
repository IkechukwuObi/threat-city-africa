"""Ops: how each refresh ran, what it cost and how well its checks did, for the site's ops panel.

Run as the last step before publishing:  python -m threatcity.ops ../web/public/data

- Latency: each step's time in this run, read from GitHub's own record of the job, and the median
  over recent runs.
- Failures and retries: recent pipeline runs from the GitHub API (a run that was re-run has an
  attempt number above one).
- Cost: what this refresh spent, line by line. Everything runs on free tiers, so it is zero; the
  panel says why for each line rather than only showing the total.
- Evals: the Auditor's pass rate, the share of open model lines that passed their checks, and the
  share of analyst write-ups that passed theirs.
- Feeds: which sources answered.

Outside GitHub Actions the API parts are skipped and the rest is still written.
"""

from __future__ import annotations

import json
import os
import statistics
import sys
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path

KEEP_RUNS = 96
AZURE_FREE_CHARS = 500_000
WORKFLOW = "pipeline.yml"


def _load(path: Path, default):
    try:
        return json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return default


def _api(path: str) -> dict | None:
    repo, token = os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_TOKEN")
    if not repo or not token:
        return None
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/{path}",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "threat-city-pipeline/0.1 (portfolio research project)",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:  # noqa: S310 - fixed https host
            return json.loads(r.read())
    except Exception as exc:  # noqa: BLE001 - ops data is optional
        print(f"ops: GitHub API skipped ({type(exc).__name__})", file=sys.stderr)
        return None


def _t(s: str | None) -> datetime | None:
    return datetime.fromisoformat(s.replace("Z", "+00:00")) if s else None


def _secs(a: str | None, b: str | None) -> float | None:
    x, y = _t(a), _t(b)
    return round((y - x).total_seconds(), 1) if x and y else None


def steps(jobs: dict | None) -> list[dict]:
    """Finished steps of this run, with their time in seconds."""
    out = []
    for job in (jobs or {}).get("jobs", []):
        for st in job.get("steps", []):
            sec = _secs(st.get("started_at"), st.get("completed_at"))
            if sec is None or st["name"].startswith(("Set up job", "Post ", "Complete job")):
                continue
            out.append({"name": st["name"], "seconds": sec, "ok": st.get("conclusion") == "success"})
    return out


def history(runs: dict | None) -> list[dict]:
    out = []
    for r in (runs or {}).get("workflow_runs", []):
        out.append(
            {
                "id": r["id"],
                "attempt": r.get("run_attempt", 1),
                "event": r.get("event"),
                "started": r.get("run_started_at"),
                "seconds": _secs(r.get("run_started_at"), r.get("updated_at")),
                "status": r.get("status"),
                "conclusion": r.get("conclusion"),
                "url": r.get("html_url"),
            }
        )
    return out


def _rate(d: dict | None) -> float | None:
    if not d or not d.get("tried"):
        return None
    return round(d["passed"] / d["tried"], 3)


def cost(usage: dict) -> dict:
    chars = int(usage.get("chars") or 0)
    lines = [
        {
            "item": "Pipeline runner",
            "detail": "GitHub Actions on a public repo: standard runners are free",
            "usd": 0,
        },
        {
            "item": "Open model analysis",
            "detail": "Qwen2.5 7B runs on the runner itself through Ollama",
            "usd": 0,
        },
        {
            "item": "Voices",
            "detail": f"Azure Speech free tier, {chars:,} of {AZURE_FREE_CHARS:,} characters used this month; "
            "the free tier cannot bill, and Kokoro covers the rest on the runner",
            "usd": 0,
        },
        {
            "item": "Hosting",
            "detail": "A static site on Vercel: no servers or functions run per visit",
            "usd": 0,
        },
    ]
    return {"per_refresh_usd": 0, "lines": lines, "azure_chars_month": chars}


def build(data_dir: Path, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    prev = _load(data_dir / "ops.json", {})
    run_id, attempt = os.environ.get("GITHUB_RUN_ID"), os.environ.get("GITHUB_RUN_ATTEMPT", "1")
    this = _api(f"actions/runs/{run_id}") if run_id else None
    jobs = _api(f"actions/runs/{run_id}/attempts/{attempt}/jobs") if run_id else None
    past = history(_api(f"actions/workflows/{WORKFLOW}/runs?per_page=40"))

    desk = _load(data_dir / "desk.json", {})
    writeups = _load(data_dir / "writeups.json", {})
    board = _load(data_dir / "scoreboard.json", {})
    fb = _load(data_dir / "feedback.json", {})
    latest = _load(data_dir / "latest.json", {})
    news = _load(data_dir / "news.json", {})
    usage = _load(data_dir.parent / "audio" / "usage.json", {})

    st = steps(jobs)
    started = (this or {}).get("run_started_at")
    current = {
        "at": now.isoformat(timespec="seconds"),
        "run_id": int(run_id) if run_id else None,
        "attempt": int(attempt),
        "seconds": _secs(started, now.isoformat()) if started else None,
        "steps": st,
        "auditor": (desk.get("audit") or {}).get("pass_rate"),
        "model_lines": _rate(desk.get("ai_eval")),
        "writeups": _rate(writeups.get("stats")),
    }
    runs = [r for r in prev.get("runs", []) if r.get("run_id") != current["run_id"] or not r.get("run_id")]
    # Backfill run times from the GitHub run history, so the chart has a shape from day one.
    have = {(r.get("run_id"), r.get("attempt")) for r in runs} | {(current["run_id"], current["attempt"])}
    for p in past:
        if (
            p["status"] != "completed"
            or not p["seconds"]
            or not p["started"]
            or (p["id"], p["attempt"]) in have
        ):
            continue
        runs.append(
            {
                "at": p["started"],
                "run_id": p["id"],
                "attempt": p["attempt"],
                "seconds": p["seconds"],
                "steps": [],
                "ok": p["conclusion"] == "success",
            }
        )
    runs.sort(key=lambda r: r.get("at") or "")
    runs = (runs + [current])[-KEEP_RUNS:]

    by_step: dict[str, list[float]] = {}
    for r in runs:
        for s in r.get("steps", []):
            by_step.setdefault(s["name"], []).append(s["seconds"])
    totals = [r["seconds"] for r in runs if r.get("seconds")]

    day_ago = now - timedelta(hours=24)
    recent = [r for r in past if r["started"] and _t(r["started"]) >= day_ago]
    failed = [r for r in past if r["conclusion"] in ("failure", "timed_out", "cancelled", "startup_failure")]
    audit = desk.get("audit") or {}
    out = {
        "generated_at": now.isoformat(timespec="seconds"),
        "current": current,
        "latency": {
            "median_seconds": round(statistics.median(totals), 1) if totals else None,
            "steps": [
                {"name": k, "median_seconds": round(statistics.median(v), 1), "last_seconds": v[-1]}
                for k, v in by_step.items()
            ],
        },
        "reliability": {
            "runs_24h": len(recent),
            "failed_24h": sum(1 for r in recent if r in failed),
            "retried_24h": sum(1 for r in recent if (r["attempt"] or 1) > 1),
            "failed": failed[:8],
        },
        "cost": cost(usage),
        "evals": {
            "auditor": {
                "pass_rate": audit.get("pass_rate"),
                "checked": audit.get("checked"),
                "struck": audit.get("struck"),
                "restored": audit.get("restored"),
                "reasons": audit.get("reasons", [])[:5],
            },
            "model_lines": {**(desk.get("ai_eval") or {}), "pass_rate": _rate(desk.get("ai_eval"))},
            "writeups": {**(writeups.get("stats") or {}), "pass_rate": _rate(writeups.get("stats"))},
            "scoreboard": {
                k: board.get(k)
                for k in (
                    "date",
                    "precision",
                    "recall",
                    "f1",
                    "n",
                    "positives",
                    "task",
                    "labelled_by",
                    "misses",
                )
            },
            "feedback": {"accepted": len(fb.get("accepted", [])), "held": len(fb.get("held", []))},
        },
        "feeds": [
            *(
                {"name": f["name"], "ok": f.get("mode") == "live", "rows": f.get("rows")}
                for f in latest.get("feeds", [])
            ),
            *(
                {"name": f["outlet"], "ok": f["ok"], "rows": f.get("items"), "error": f.get("error")}
                for f in news.get("feeds", [])
            ),
        ],
        "runs": runs,
    }
    (data_dir / "ops.json").write_text(json.dumps(out, separators=(",", ":")))
    print(
        f"ops: run {current['seconds']}s, auditor {current['auditor']}, model lines {current['model_lines']}, "
        f"{out['reliability']['failed_24h']} failed in 24h"
    )
    return out


if __name__ == "__main__":
    build(Path(sys.argv[1] if len(sys.argv) > 1 else "../web/public/data"))
