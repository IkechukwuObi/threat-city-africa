"""Lindela opens a health case when a source breaks or the refresh stops, and closes it with a reason."""

from datetime import UTC, datetime, timedelta

from threatcity import lindela

T0 = datetime(2026, 12, 16, 8, 0, tzinfo=UTC)


def news(ok: bool, at: datetime, route: str | None = None) -> dict:
    f = {"outlet": "News24", "ok": ok}
    if ok:
        f["items"] = 2
        if route:
            f["route"] = route
    else:
        f["error"] = "connection failed"
    return {"fetched_at": at.isoformat(), "items": [], "feeds": [f]}


def step(prev: dict, ok: bool, at: datetime, route: str | None = None) -> dict:
    return lindela.build(prev, {"feeds": []}, news(ok, at, route), at, at.isoformat())


def test_failing_source_opens_a_case_and_recovery_closes_it_with_the_route():
    s = {}
    for i in range(3):
        s = step(s, False, T0 + timedelta(minutes=15 * i))
    open_ = [c for c in s["cases"] if c["state"] == "Open"]
    assert open_ and open_[0]["title"] == "News24 feed failing" and open_[0]["id"].startswith("HC-")
    s = step(s, True, T0 + timedelta(minutes=45), "fallback 2, Google News")
    c = [c for c in s["cases"] if c["title"] == "News24 feed failing"][0]
    assert c["state"] == "Closed" and "Google News" in c["close_reason"]


def test_a_refresh_gap_is_recorded_and_closed_by_the_next_run():
    s = step({}, True, T0)
    s = step(s, True, T0 + timedelta(hours=4))
    gap = [c for c in s["cases"] if c["title"].startswith("Refresh stopped")]
    assert gap and gap[0]["state"] == "Closed" and gap[0]["severity"] == "medium"


def test_planned_sources_show_as_switched_off():
    s = step({}, True, T0)
    planned = s["groups"][-1]
    assert planned["name"].startswith("Planned") and all(i["status"] == "planned" for i in planned["items"])
