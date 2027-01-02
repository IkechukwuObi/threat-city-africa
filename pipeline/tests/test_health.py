from datetime import UTC, datetime, timedelta

from threatcity import health
from threatcity.http import why

T0 = datetime(2026, 12, 14, 8, 0, tzinfo=UTC)


def ob(name="BleepingComputer", ok=True, fp="a", at="t0", error=None, count=3):
    return {"name": name, "ok": ok, "count": count, "error": error, "fp": fp, "at": at}


def test_failures_count_up_and_a_success_clears_them():
    s = health.merge(None, [ob(ok=False, at="1", error="HTTP 403")], T0)
    assert s["sources"]["BleepingComputer"]["status"] == "degraded"
    for n in range(2, 4):
        s = health.merge(s, [ob(ok=False, at=str(n), error="HTTP 403")], T0 + timedelta(minutes=15 * n))
    src = s["sources"]["BleepingComputer"]
    assert src["status"] == "failing" and src["last_error"] == "HTTP 403" and src["history"] == "000"
    s = health.merge(s, [ob(at="4")], T0 + timedelta(hours=2))
    assert s["sources"]["BleepingComputer"]["status"] == "healthy"


def test_same_data_seen_twice_is_not_a_new_attempt():
    s = health.merge(None, [ob(at="x")], T0)
    s = health.merge(s, [ob(at="x")], T0 + timedelta(minutes=15))
    assert s["sources"]["BleepingComputer"]["history"] == "1"


def test_a_source_that_answers_but_never_changes_goes_quiet():
    s = health.merge(None, [ob(at="1", fp="a")], T0)
    later = T0 + timedelta(hours=30)  # BleepingComputer normally goes at most 24 hours
    s = health.merge(s, [ob(at="2", fp="a")], later)
    assert s["sources"]["BleepingComputer"]["status"] == "quiet"
    s = health.merge(s, [ob(at="3", fp="b")], later + timedelta(minutes=15))
    assert s["sources"]["BleepingComputer"]["status"] == "healthy"


def test_observations_read_both_feed_lists():
    latest = {"generated_at": "g", "feeds": [{"name": "CISA KEV", "mode": "live", "rows": 5, "version": "v"}]}
    news = {
        "fetched_at": "f",
        "items": [{"id": "n1", "outlet": "ITWeb"}],
        "feeds": [
            {"outlet": "ITWeb", "ok": True, "items": 1},
            {"outlet": "News24", "ok": False, "error": "HTTP 403"},
        ],
    }
    got = {o["name"]: o for o in health.observations(latest, news)}
    assert got["CISA KEV"]["ok"] and got["ITWeb"]["count"] == 1 and got["News24"]["error"] == "HTTP 403"


def test_why_names_the_http_status_not_a_number_in_the_address():
    assert (
        why(RuntimeError("GET failed for https://x.test/feed/450: 403 Client Error: Forbidden for url"))
        == "HTTP 403"
    )
    assert why(RuntimeError("GET failed: Read timed out")) == "timed out"
    assert why(ValueError("boom")) == "ValueError"


def test_engine_finds_the_last_success_from_its_steps():
    from datetime import UTC, datetime

    from threatcity import health

    now = datetime(2026, 12, 16, 9, 0, tzinfo=UTC)
    ops = {
        "runs": [{"at": "2026-12-16T08:00:00+00:00", "steps": [{"ok": True}]}],
        "current": {"at": "2026-12-16T08:45:00+00:00", "steps": [{"ok": True}], "seconds": 400},
    }
    e = health.engine_from(ops, now)
    assert e["last_success"] == "2026-12-16T08:45:00+00:00" and e["minutes_since_success"] == 15


def test_kev_is_judged_by_its_catalogue_date():
    from datetime import UTC, datetime

    from threatcity import health

    now = datetime(2026, 12, 16, 2, 0, tzinfo=UTC)
    latest = {
        "generated_at": now.isoformat(),
        "feeds": [{"name": "CISA KEV", "rows": 1826, "version": "2026.12.11", "mode": "live"}],
    }
    doc = health.merge(None, health.observations(latest, {}), now)
    assert doc["sources"]["CISA KEV"]["status"] == "quiet"
