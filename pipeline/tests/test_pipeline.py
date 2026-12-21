"""End to end: run one sample pass into temporary folders and check the gold contract."""

import json
from datetime import UTC, date, datetime, timedelta

from threatcity import run as runner


def test_sample_run_produces_gold_contract(tmp_path, monkeypatch):
    kev_fixture = {
        "catalog_version": "test",
        "released": "2026-12-01",
        "records": [
            {
                "cve": "CVE-2026-0001",
                "vendor": "Acme",
                "product": "Router",
                "name": "Acme bug",
                "date_added": "2026-12-01",
                "due_date": "2026-12-22",
                "ransomware": True,
                "description": "x",
                "cwes": [],
            }
        ],
    }
    monkeypatch.setattr(runner, "_kev", lambda mode: kev_fixture)
    out = tmp_path / "data"
    latest = runner.run(
        "sample", out_dir=out, lake_dir=tmp_path / "lake", now=datetime(2026, 12, 12, 7, tzinfo=UTC)
    )
    assert latest["data_mode"] == "sample"
    assert latest["totals"]["sources"] == 1000
    assert {c["category"] for c in latest["categories"]} <= {
        "SSH brute force",
        "Login brute force",
        "Web attack",
        "Mail abuse",
        "Compromised host",
    }
    assert latest["totals"]["located_pct"] > 95
    assert all(a["endLat"] == latest["viewpoint"]["lat"] for a in latest["arcs"])
    assert all(s["src_ip"].endswith(".x") for s in latest["top_sources"])
    assert latest["layers"]["bronze"] >= latest["layers"]["silver"] > 0
    hist = json.loads((out / "history.json").read_text())
    assert hist["hours"] == ["2026-12-12T07:00"]
    kev_out = json.loads((out / "kev.json").read_text())
    assert kev_out["ransomware_known"] == 1
    events = json.loads((out / "events.json").read_text())
    assert 1 <= len(events["headline"]) <= 5
    ids = {e["id"] for e in events["events"]}
    assert set(events["headline"]) <= ids
    for e in events["events"]:
        assert e["source_url"].startswith("https://")
        assert e["global"] or (e["lat"] is not None and e["lng"] is not None)
    kev_event = next(e for e in events["events"] if e["kind"] == "exploited")
    assert kev_event["source_url"].endswith("CVE-2026-0001")


def test_history_appends_and_keeps_window(tmp_path):
    from threatcity import gold

    path = tmp_path / "history.json"
    for hour in range(3):
        latest = {
            "generated_at": f"2026-12-12T0{hour}:00:00+00:00",
            "data_mode": "sample",
            "countries": [{"iso2": "ZA", "sources": hour + 1}],
            "totals": {"sources": 10 + hour, "africa_sources": hour + 1},
        }
        path.write_text(json.dumps(gold.update_history(path, latest)))
    hist = json.loads(path.read_text())
    assert hist["series"]["ZA"] == [1, 2, 3]
    assert hist["series"]["_total"] == [10, 11, 12]


def test_old_hourly_points_read_as_top_of_hour(tmp_path):
    from threatcity import gold

    path = tmp_path / "history.json"
    path.write_text(json.dumps({"hours": ["2026-12-12T06"], "series": {"_total": [5]}}))
    latest = {
        "generated_at": "2026-12-12T06:30:00+00:00",
        "data_mode": "live",
        "countries": [],
        "totals": {"sources": 7, "africa_sources": 1},
    }
    hist = gold.update_history(path, latest)
    assert hist["hours"] == ["2026-12-12T06:00", "2026-12-12T06:30"]
    assert hist["series"]["_total"] == [5, 7]


def test_dshield_reused_within_the_hour(tmp_path, monkeypatch):
    from datetime import UTC, datetime, timedelta

    from threatcity import run as run_mod

    monkeypatch.setattr(run_mod, "CACHE_DIR", tmp_path)
    calls = []
    monkeypatch.setattr(run_mod.dshield, "fetch_topports", lambda: calls.append(1) or [{"port": 22}])
    monkeypatch.setattr(run_mod.dshield, "fetch_block", lambda: [])
    t0 = datetime(2026, 12, 12, 7, 17, tzinfo=UTC)
    run_mod._dshield(t0)
    run_mod._dshield(t0 + timedelta(minutes=30))
    assert len(calls) == 1
    run_mod._dshield(t0 + timedelta(minutes=60))
    assert len(calls) == 2


def test_home_findings_pin_to_a_province_and_never_finer():
    import polars as pl

    from threatcity import gold
    from threatcity.feeds.geocity import _clean

    net = pl.DataFrame(
        {
            "src_ip": ["1.1.1.1", "1.1.1.2", "1.1.1.3"],
            "src_country": ["ZA", "ZA", "ZA"],
            "src_country_name": ["South Africa"] * 3,
            "src_lat": [-29.0] * 3,
            "src_lng": [24.0] * 3,
            "src_continent": ["Africa"] * 3,
            "count": [5, 3, 1],
            "finding_category": ["SSH brute force"] * 3,
            "severity_id": [3] * 3,
        }
    )
    vulns = pl.DataFrame(
        schema={
            "cve": pl.Utf8,
            "vendor": pl.Utf8,
            "product": pl.Utf8,
            "title": pl.Utf8,
            "date_added": pl.Date,
            "due_date": pl.Date,
            "ransomware": pl.Boolean,
        }
    )
    seen: list[tuple[list[str], str]] = []

    def locate(ips, iso2):
        seen.append((ips, iso2))
        return {
            "city": "Durban",
            "region": "KwaZulu-Natal",
            "lat": -29.86,
            "lng": 31.02,
            "city_share": 0.67,
            "precision": "city",
        }

    now = datetime(2026, 12, 12, 10, 0, tzinfo=UTC)
    out = gold.build_events(net, {"subnets": []}, vulns, now, locate)
    wave = next(e for e in out["events"] if e["kind"] == "wave")
    # POPIA: South African addresses go no finer than the province, and the city is dropped.
    assert wave["city"] is None and wave["region"] == "KwaZulu-Natal" and wave["precision"] == "province"
    assert (wave["lat"], wave["lng"]) == gold.PROVINCE_CENTRE["KwaZulu-Natal"]
    assert ("ZA" in {iso for _, iso in seen}) and sorted(seen[0][0]) == ["1.1.1.1", "1.1.1.2", "1.1.1.3"]
    plain = gold.build_events(net, {"subnets": []}, vulns, now)
    assert all(e["precision"] == "country" and e["city"] is None for e in plain["events"])
    assert _clean("Centurion (Highveld)") == "Centurion"


def test_headline_opens_with_most_critical():
    import polars as pl

    from threatcity import gold

    net = pl.DataFrame(
        {
            "src_ip": ["1.1.1.1", "2.2.2.2", "2.2.2.3"],
            "src_country": ["ZA", "NG", "NG"],
            "src_country_name": ["South Africa", "Nigeria", "Nigeria"],
            "src_lat": [-29.0, 9.0, 9.0],
            "src_lng": [24.0, 8.0, 8.0],
            "src_continent": ["Africa"] * 3,
            "count": [5, 3, 1],
            "finding_category": ["SSH brute force", "Web attack", "Web attack"],
            "severity_id": [3] * 3,
        }
    )
    vulns = pl.DataFrame(
        {
            "cve": ["CVE-2026-0001"],
            "vendor": ["Acme"],
            "product": ["Gateway"],
            "title": ["Remote code execution"],
            "date_added": [date(2026, 12, 8)],
            "due_date": [date(2026, 12, 29)],
            "ransomware": [True],
        }
    )
    now = datetime(2026, 12, 12, 10, 7, tzinfo=UTC)
    first = gold.build_events(net, {"subnets": []}, vulns, now)
    old = {e["id"] for e in first["events"]} - {"wave-za-ssh-brute-force"}
    out = gold.build_events(net, {"subnets": []}, vulns, now, seen=old)
    by_id = {e["id"]: e for e in out["events"]}
    rank = {"critical": 2, "high": 1, "medium": 0}
    sevs = [rank[by_id[i]["severity"]] for i in out["headline"]]
    assert sevs == sorted(sevs, reverse=True)
    assert by_id[out["headline"][0]]["severity"] == "critical"
    assert out["generated_at"] == now.isoformat()
    assert by_id["wave-za-ssh-brute-force"]["new"] is True


def test_analyst_agents_flag_a_spike_and_recommend_action():
    import polars as pl

    from threatcity import analyst

    assert analyst.robust_z([100, 102, 99, 101, 100, 180])["state"] == "spike"
    assert analyst.robust_z([100, 102, 99, 101, 100, 101])["state"] == "steady"
    assert analyst.robust_z([0, 0, 100, 101]) is None  # baseline still building
    net = pl.DataFrame(
        {
            "src_ip": ["1.1.1.1", "1.1.1.2"],
            "src_country": ["NG"] * 2,
            "finding_category": ["Web attack", "Web attack"],
            "finding_categories": ["Web attack, SSH brute force", "Web attack"],
            "count": [3, 1],
        }
    )
    events = {
        "events": [
            {
                "id": "wave-ng-web-attack",
                "kind": "wave",
                "score": 88.0,
                "severity": "critical",
                "category": "Web attack",
                "country": "Nigeria",
                "iso2": "NG",
                "metric": 2,
                "detail": "",
                "observed_at": "2026-12-12T10:00:00+00:00",
            }
        ]
    }
    hist = {"series": {"NG": [100, 102, 99, 101, 100, 180]}}
    out = analyst.analyse(events, net, hist, datetime(2026, 12, 12, 10, 7, tzinfo=UTC))
    a = out["events"][0]["analysis"]
    assert a["trend"] == "spike"
    agents = [s["agent"] for s in a["signals"]]
    assert agents == ["Kagiso", "Craig", "Michelle"]
    assert "1 on more than one attack list" in a["signals"][2]["finding"]
    assert a["action"].startswith("Put virtual patches")
    assert any("genuine spike" in line for line in a["lines"])
    assert len(a["speakers"]) == len(a["lines"])
    assert a["speakers"][0] == "Craig" and a["speakers"][-1] == "Johan"


def test_soc_cases_open_advance_and_close():
    from threatcity import soc

    t0 = datetime(2026, 12, 12, 10, 0, tzinfo=UTC)
    ev = {
        "id": "wave-ng-web-attack",
        "title": "Web surge",
        "severity": "high",
        "score": 75.0,
        "country": "Nigeria",
    }
    crit = {"id": "kev-x", "title": "Gateway exploited", "severity": "critical", "score": 95.0}
    cases, seq, tally = soc.update_cases({}, [ev, crit], t0)
    by = {c["event_id"]: c for c in cases}
    assert by["wave-ng-web-attack"]["state"] == "Triaged"
    assert by["kev-x"]["state"] == "Response recommended"
    assert by["kev-x"]["owner"] == "Johan" and by["kev-x"]["next_agent"] == "Thandi"
    assert by["wave-ng-web-attack"]["owner"] == "Kagiso" and by["wave-ng-web-attack"]["stage"] == 1
    assert by["kev-x"]["handoffs"] == 2
    assert tally["opened"] == 2 and by["kev-x"]["id"] == "TC-20261212-002"
    t1 = t0 + timedelta(minutes=15)
    cases, seq, _ = soc.update_cases({"cases": cases, "seq": seq}, [ev], t1)
    by = {c["event_id"]: c for c in cases}
    # Staying on the feeds is not evidence: without a new signal the case stays triaged.
    assert by["wave-ng-web-attack"]["state"] == "Triaged"
    for k in range(2):
        cases, seq, tally = soc.update_cases(
            {"cases": cases, "seq": seq}, [ev], t1 + timedelta(minutes=15 * (k + 1))
        )
    closed = {c["event_id"]: c for c in cases}["kev-x"]
    assert closed["state"] == "Closed" and closed["next_agent"] is None and closed["stage"] == 5


def test_items_the_desk_has_carried_for_hours_age_down_and_a_surge_resets_them():
    from threatcity import gold

    now = datetime(2026, 12, 12, 20, 0, tzinfo=UTC)
    fresh = {"id": "w", "score": 88.0, "severity": "critical", "metric": 100}
    gold.age_down(fresh, None, now)
    assert fresh["severity"] == "critical" and fresh["hours_on_desk"] == 0
    old = {"id": "w", "score": 88.0, "severity": "critical", "metric": 110}
    gold.age_down(old, {"first_seen": "2026-12-12T13:00:00+00:00", "metric": 100}, now)
    assert old["severity"] == "high" and old["score"] == 73.0 and old["aged"] is True
    surge = {"id": "w", "score": 88.0, "severity": "critical", "metric": 200}
    gold.age_down(surge, {"first_seen": "2026-12-12T13:00:00+00:00", "metric": 100}, now)
    assert surge["severity"] == "critical" and surge["first_seen"] == now.isoformat()


def test_confirmed_exploitation_keeps_its_severity_however_long_the_desk_carries_it():
    from threatcity import gold

    now = datetime(2026, 12, 13, 20, 0, tzinfo=UTC)
    kev = {"id": "k", "kind": "exploited", "score": 76.0, "severity": "high", "metric": None}
    gold.age_down(kev, {"first_seen": "2026-12-12T11:00:00+00:00", "metric": None}, now)
    assert kev["severity"] == "high" and kev["score"] == 76.0 and "aged" not in kev
    assert kev["hours_on_desk"] == 33.0
