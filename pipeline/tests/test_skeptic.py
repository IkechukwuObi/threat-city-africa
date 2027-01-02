"""Mandla the skeptic, the data quality tests, the freshness check and the warehouse writer."""

import json
from datetime import UTC, datetime, timedelta

import polars as pl

from threatcity import quality, skeptic, warehouse
from threatcity import run as runner

NOW = datetime(2026, 12, 12, 7, tzinfo=UTC)
KEV = {
    "catalog_version": "2026.12.11",
    "records": [
        {
            "cve": "CVE-2026-0001",
            "vendor": "Acme",
            "product": "Router",
            "name": "Acme bug",
            "date_added": "2026-12-11",
            "due_date": "2026-12-22",
            "ransomware": True,
            "description": "x",
            "cwes": [],
        }
    ],
}


def _net(n_za=3, n_us=5):
    rows = [
        {"src_ip": f"1.0.0.{i}", "src_country": "ZA", "finding_category": "Web attack"} for i in range(n_za)
    ]
    rows += [
        {"src_ip": f"2.0.0.{i}", "src_country": "US", "finding_category": "Web attack"} for i in range(n_us)
    ]
    return pl.DataFrame(rows)


def _wave(**kw):
    e = {
        "id": "wave-us-web-attack",
        "kind": "wave",
        "score": 80.0,
        "severity": "high",
        "title": "Web application exploitation surge from United States of America",
        "detail": "5 malicious IPs",
        "category": "Web attack",
        "iso2": "US",
        "country": "United States of America",
        "lat": 39.5,
        "lng": -97.5,
        "global": False,
        "precision": "country",
        "metric": 5,
        "source_name": "blocklist.de web attack list",
        "source_url": "https://lists.blocklist.de/lists/apache.txt",
        "observed_at": NOW.isoformat(),
    }
    e.update(kw)
    return e


def _vulns():
    return pl.DataFrame([{"cve": "CVE-2026-0001"}])


def test_a_finding_whose_count_does_not_match_the_feed_is_held():
    events = {"headline": ["wave-us-web-attack"], "events": [_wave(metric=50)]}
    report = skeptic.review(events, _net(), {"subnets": []}, _vulns(), NOW)
    assert events["events"] == [] and events["headline"] == []
    assert events["held"][0]["failed"] == ["claim_in_source"]
    assert report["counts"] == {"checked": 1, "passed": 0, "capped": 0, "held": 1}


def test_a_dead_source_link_holds_the_finding():
    events = {"headline": [], "events": [_wave()]}
    skeptic.review(events, _net(), {"subnets": []}, _vulns(), NOW, probe=lambda url: (False, "answered 404"))
    assert events["held"][0]["failed"] == ["source_live"]


def test_a_single_source_critical_is_capped_at_high_and_a_backed_one_stays():
    lone = {"headline": [], "events": [_wave(score=90.0, severity="critical")]}
    skeptic.review(lone, _net(), {"subnets": []}, _vulns(), NOW)
    e = lone["events"][0]
    assert e["severity"] == "high" and e["single_source"] and e["checks"]["verdict"] == "capped"
    backed = {"headline": [], "events": [_wave(score=90.0, severity="critical")]}
    skeptic.review(backed, _net(), {"subnets": [{"country": "US", "attacks": 9}]}, _vulns(), NOW)
    assert backed["events"][0]["severity"] == "critical"
    assert backed["events"][0]["checks"]["sources"] == ["SANS ISC DShield block list", "blocklist.de"]


def test_buza_never_lets_an_ai_claim_or_a_company_through_without_the_source():
    events = {
        "headline": [],
        "events": [_wave(title="AI-powered web attack surge"), _wave(id="b", organisation="Acme Bank")],
    }
    skeptic.review(events, _net(), {"subnets": []}, _vulns(), NOW)
    assert {h["id"]: h["failed"] for h in events["held"]} == {
        "wave-us-web-attack": ["ai_powered"],
        "b": ["organisation"],
    }


def test_stories_are_tagged_ai_powered_only_on_the_outlet_word():
    stories = {
        "items": [
            {
                "id": "a",
                "title": "Deepfake voice scam hits SA bank customers",
                "url": "https://x.co.za/a",
                "published": NOW.isoformat(),
            },
            {
                "id": "b",
                "title": "Ransomware hits a municipality",
                "url": "https://x.co.za/b",
                "published": NOW.isoformat(),
            },
            {
                "id": "c",
                "title": "Old story",
                "url": "https://x.co.za/c",
                "published": (NOW - timedelta(days=9)).isoformat(),
            },
        ]
    }
    verdicts = skeptic.review_news(stories, NOW, 72)
    assert [n["id"] for n in stories["items"]] == ["a", "b"]
    assert [n["ai_powered"] for n in stories["items"]] == [True, False]
    assert verdicts[2]["verdict"] == "held"


def test_a_sample_run_passes_buza_and_the_quality_tests(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "_kev", lambda mode: KEV)
    out = tmp_path / "data"
    runner.run("sample", out_dir=out, lake_dir=tmp_path / "lake", now=NOW)
    events = json.loads((out / "events.json").read_text())
    assert events["held"] == []
    assert all(e["checks"]["by"] == "Mandla" for e in events["events"])
    report = json.loads((out / "skeptic.json").read_text())
    assert len(report["checklist"]) == 9 and report["counts"]["held"] == 0
    (out / "kev.json").write_text(json.dumps({"catalog_version": "2026.12.11"}))
    q = quality.run(out, now=NOW + timedelta(minutes=5), cache=tmp_path / "nocache")
    tests = [r for r in q["results"] if r["kind"] == "test"]
    assert all(r["passed"] for r in tests), [r for r in tests if not r["passed"]]
    assert q["passed"] and "dshield" in q["stale"]  # no DShield cache in this test


def test_quality_fails_on_a_missing_link_a_duplicate_or_a_bad_coordinate(tmp_path):
    good = _wave(checks={"verdict": "pass"})
    evs = [good, dict(good), _wave(id="x", source_url="http://a", lat=200, checks={"verdict": "pass"})]
    (tmp_path / "events.json").write_text(json.dumps({"events": evs, "held": []}))
    (tmp_path / "skeptic.json").write_text(json.dumps({"agent": "Mandla"}))
    q = quality.run(tmp_path, now=NOW, cache=tmp_path)
    failed = {r["check"] for r in q["results"] if r["kind"] == "test" and not r["passed"]}
    assert failed == {"duplicates: findings", "geo: coordinates", "source link: https"} and not q["passed"]


def test_warehouse_rows_and_write_through_rest(tmp_path, monkeypatch):
    monkeypatch.setattr(runner, "_kev", lambda mode: KEV)
    out = tmp_path / "data"
    runner.run("sample", out_dir=out, lake_dir=tmp_path / "lake", now=NOW)
    quality.run(out, now=NOW, cache=tmp_path)
    rows = warehouse.build_rows(out, NOW)
    assert rows["run"]["data_mode"] == "sample"
    assert {e["verdict"] for e in rows["events"]} <= {"pass", "capped"}
    assert any(c["check_name"].startswith("buza: ") for c in rows["checks"])

    calls = []

    class Fake:
        headers: dict = {}

        def request(self, method, url, params=None, data=None, headers=None, timeout=None):
            calls.append((method, url.rsplit("/v1/", 1)[1], params))
            body = json.loads(data) if data else None

            class R:
                status_code = 201
                content = b"x"

                def json(self_inner):
                    if url.endswith("pipeline_runs") and method == "POST":
                        return [{"id": 7}]
                    if url.endswith("sources"):
                        return [{"name": s["name"], "id": i} for i, s in enumerate(body)]
                    return []

            return R()

    db = warehouse.Rest("https://example.supabase.co", "sb_secret_test", session=Fake())
    assert "Authorization" not in db.s.headers
    assert warehouse.write(db, rows, ok=True) == 7
    tables = [c[1] for c in calls]
    news = ["news_items"] if rows["news"] else []  # a sample run has no stories
    assert tables == [
        "pipeline_runs",
        "sources",
        "events",
        "event_snapshots",
        "country_activity",
        *news,
        "quality_results",
        "rpc/prune_history",
        "pipeline_runs",
    ]
    assert calls[2][2] == {"on_conflict": "event_key"}


def test_warehouse_skips_quietly_without_the_secret(monkeypatch, capsys):
    monkeypatch.delenv("SUPABASE_SERVICE_KEY", raising=False)
    monkeypatch.setattr("sys.argv", ["warehouse", "/nowhere"])
    warehouse.main()
    assert "no SUPABASE_SERVICE_KEY" in capsys.readouterr().out


def test_soc_runs_like_a_real_desk_tiers_states_sla_mitre_and_handover():
    from threatcity import socops

    now = datetime(2026, 12, 13, 9, 0, tzinfo=UTC)
    opened = (now - timedelta(hours=2)).isoformat()
    cases = [
        {
            "id": "A",
            "title": "x",
            "severity": "high",
            "state": "New",
            "opened_at": opened,
            "event_id": "e1",
            "history": [{"at": opened, "state": "New"}],
        },
        {
            "id": "B",
            "title": "y",
            "severity": "medium",
            "state": "Response recommended",
            "opened_at": opened,
            "event_id": "e2",
            "history": [
                {"at": opened, "state": "New"},
                {"at": opened, "state": "Triaged"},
                {"at": opened, "state": "Response recommended"},
            ],
        },
    ]
    h = socops.apply(cases, [{"id": "e1", "technique": "T1190"}, {"id": "e2", "technique": "T1110"}], now)
    a, b = cases
    assert (a["tier"], a["queue_state"], a["sla"]["state"]) == ("L1", "New", "breached")  # 30 min to triage
    assert (b["tier"], b["queue_state"], b["sla"]["state"]) == ("L3", "Escalated", "met")
    assert a["mitre"]["tactic"] == "Initial Access" and b["mitre"]["technique"] == "Brute Force"
    assert h["shift"] == "Morning shift" and h["tiers"] == {"L1": 1, "L2": 0, "L3": 1} and "A" in h["text"]
