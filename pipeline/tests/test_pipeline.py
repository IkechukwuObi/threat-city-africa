"""End to end: run one sample pass into temporary folders and check the gold contract."""

import json
from datetime import UTC, date, datetime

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


def test_events_pin_to_the_most_common_city_when_located():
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
    assert wave["city"] == "Durban" and wave["precision"] == "city" and wave["lat"] == -29.86
    assert ("ZA" in {iso for _, iso in seen}) and sorted(seen[0][0]) == ["1.1.1.1", "1.1.1.2", "1.1.1.3"]
    plain = gold.build_events(net, {"subnets": []}, vulns, now)
    assert all(e["precision"] == "country" and e["city"] is None for e in plain["events"])
    assert _clean("Centurion (Highveld)") == "Centurion"


def test_headline_leads_with_new_events():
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
    assert out["headline"][0] == "wave-za-ssh-brute-force"
    assert out["generated_at"] == now.isoformat()
    assert next(e for e in out["events"] if e["id"] == "wave-za-ssh-brute-force")["new"] is True
    # A KEV entry from four days ago no longer outranks this cycle's activity.
    assert out["headline"].index("kev-cve-2026-0001") > out["headline"].index("wave-ng-web-attack")
