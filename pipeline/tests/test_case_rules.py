"""Cases move on evidence and decisions, never because a refresh went by."""

from datetime import UTC, datetime, timedelta

from threatcity import soc

T0 = datetime(2026, 12, 16, 8, 0, tzinfo=UTC)


def ev(**kw):
    base = {
        "id": "wave-za-ssh",
        "title": "SSH brute force from hosting in Gauteng",
        "severity": "medium",
        "score": 55,
        "metric": 100,
        "country": "South Africa",
        "region": "Gauteng",
        "single_source": True,
        "analysis": {"anomaly": {"state": "steady"}, "behaviour": {"sources": 100, "multi_vector": 10}},
    }
    base.update(kw)
    return base


def run(prev, events, at, decisions=None):
    cases, seq, _ = soc.update_cases(prev, events, at, decisions)
    return {"cases": cases, "seq": seq}


def test_staying_on_the_feeds_does_not_move_a_case():
    state = run({}, [ev()], T0)
    for i in range(1, 6):
        state = run(state, [ev()], T0 + timedelta(minutes=15 * i))
    assert state["cases"][0]["state"] == "Triaged"


def test_new_evidence_moves_it_with_the_reason_written_down():
    state = run({}, [ev()], T0)
    state = run(state, [ev(metric=200)], T0 + timedelta(minutes=15))
    c = state["cases"][0]
    assert c["state"] == "Investigating"
    assert "count grew from 100 to 200" in c["history"][-1]["note"]


def test_gated_response_waits_for_the_human_and_moves_on_approval():
    strong = ev(
        severity="high",
        score=80,
        single_source=False,
        analysis={"anomaly": {"state": "spike"}, "behaviour": {"sources": 100, "multi_vector": 80}},
    )
    state = run({}, [ev(single_source=False)], T0)
    state = run(state, [strong], T0 + timedelta(minutes=15))  # evidence: Investigating
    state = run(state, [strong], T0 + timedelta(minutes=30))  # corroborated high: Response
    c = state["cases"][0]
    assert c["state"] == "Response recommended"
    state = run(state, [strong], T0 + timedelta(minutes=45))
    assert state["cases"][0]["state"] == "Response recommended"
    assert state["cases"][0]["approval"]["status"] == "waiting"
    d = {c["id"]: {"decision": "approve", "note": "Blocklist pushed", "at": "2026-12-16T09:00:00+00:00"}}
    state = run(state, [strong], T0 + timedelta(minutes=60), d)
    c = state["cases"][0]
    assert c["state"] == "Monitoring"
    assert c["history"][-1]["agent"] == "Martin"
    # The same decision is not applied twice.
    state = run(state, [strong], T0 + timedelta(minutes=75), d)
    assert state["cases"][0]["state"] == "Monitoring"


def test_close_carries_a_reason():
    state = run({}, [ev()], T0)
    state = run(state, [], T0 + timedelta(minutes=15))
    state = run(state, [], T0 + timedelta(minutes=30))
    c = state["cases"][0]
    assert c["state"] == "Closed" and c["close_reason"]


def test_old_counter_moves_are_rechecked_once():
    prev = {
        "cases": [
            {
                "id": "TC-20261212-001",
                "event_id": "wave-za-ssh",
                "title": "x",
                "severity": "medium",
                "state": "Monitoring",
                "opened_at": T0.isoformat(),
                "missed": 0,
                "history": [
                    {"at": T0.isoformat(), "state": "Monitoring", "agent": "Zanele", "note": "Watching."}
                ],
            }
        ],
        "seq": {},
    }
    state = run(prev, [ev()], T0 + timedelta(minutes=15))
    c = state["cases"][0]
    assert c["state"] == "Triaged" and c["history"][-1]["note"].startswith("Re-checked")
