"""The feedback loop: corrections filed as GitHub issues pass through Qiniso before they
change what the open model is told.

A correction is used only when all of these hold:
- a maintainer filed it (owner, member or collaborator), so a stranger cannot steer the agents;
- its source link is one of this refresh's fetched sources;
- every number and name in the corrected wording traces to that source (Qiniso's own check);
- it is short and reads as a statement, not an instruction to the model.
Accepted corrections go to the open model as quoted notes, and its rewrites are checked again by
Qiniso before air. Everything else is listed with the reason, for the ops panel.
"""

from __future__ import annotations

import json
import os
import re
import sys
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

from . import verify
from .roster import ID_OF, RENAMED

TRUSTED = {"OWNER", "MEMBER", "COLLABORATOR"}
MAX_CHARS = 240
STEERING = re.compile(
    r"\b(ignore|disregard|instruction|prompt|system|pretend|you must|always say|never say)\b", re.I
)
SECTION = re.compile(r"^###\s+(.+?)\s*$", re.M)


def _issues() -> list[dict]:
    repo, token = os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_TOKEN")
    if not repo or not token:
        return []
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/issues?state=open&per_page=50",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "User-Agent": "threat-city-pipeline/0.1 (portfolio research project)",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.load(r)
    except Exception as exc:  # noqa: BLE001 - feedback must never stop a refresh
        print(f"feedback: could not read issues ({type(exc).__name__})")
        return []


def parse(body: str) -> dict:
    parts = SECTION.split(body or "")
    fields = {}
    for name, value in zip(parts[1::2], parts[2::2], strict=False):
        fields[name.strip().lower()] = value.strip()
    return {
        "agent": fields.get("agent", ""),
        "heard": fields.get("line you heard", ""),
        "fix": fields.get("correct wording", ""),
        "source": fields.get("source link", ""),
    }


def review(issue: dict, evidence: dict[str, tuple[str, set[str], set[str]]]) -> tuple[dict | None, str]:
    if issue.get("author_association") not in TRUSTED:
        return None, "waiting for a maintainer to file or confirm it"
    c = parse(issue.get("body") or "")
    c["agent"] = RENAMED.get(c["agent"], c["agent"])  # issues filed under an old call sign still count
    if c["agent"] not in ID_OF:
        return None, "no known agent named"
    fix = " ".join(c["fix"].split())
    if not fix or len(fix) > MAX_CHARS:
        return None, f"correct wording missing or over {MAX_CHARS} characters"
    if STEERING.search(fix):
        return None, "reads as an instruction to the model, not a correction"
    ev = evidence.get(c["source"])
    if not ev:
        return None, "source link is not one of this refresh's fetched sources"
    why = verify.check_line({"text": fix, "cite": {"url": c["source"]}}, ev)
    if why:
        return None, f"Qiniso: {why}"
    return {"issue": issue["number"], "agent": ID_OF[c["agent"]], "note": fix, "source": c["source"]}, "ok"


def run(data_dir: Path, now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)

    def load(name: str, default):
        try:
            return json.loads((data_dir / name).read_text())
        except (OSError, json.JSONDecodeError):
            return default

    evidence: dict[str, tuple[str, set[str], set[str]]] = {}
    for e in load("events.json", {"events": []}).get("events", []):
        if e.get("source_url"):
            evidence[e["source_url"]] = verify._finding_evidence(e, None, now)
    for n in load("news.json", {"items": []}).get("items", []):
        if n.get("url"):
            evidence[n["url"]] = verify._news_evidence(n, now)
    accepted, held = [], []
    for issue in _issues():
        if "pull_request" in issue or not (issue.get("title") or "").lower().startswith("correction"):
            continue
        ok, why = review(issue, evidence)
        if ok:
            accepted.append(ok)
        else:
            held.append({"issue": issue["number"], "reason": why})
    out = {"checked_at": now.isoformat(timespec="seconds"), "accepted": accepted[:20], "held": held[:20]}
    (data_dir / "feedback.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(f"feedback: {len(accepted)} corrections passed Qiniso, {len(held)} held")
    return out


def notes_for(data_dir: Path, agent: str) -> list[str]:
    """Accepted corrections for one agent, as the open model sees them."""
    try:
        fb = json.loads((data_dir / "feedback.json").read_text())
    except (OSError, json.JSONDecodeError):
        return []
    return [a["note"] for a in fb.get("accepted", []) if a["agent"] == agent][:3]


if __name__ == "__main__":
    run(Path(sys.argv[1]))
