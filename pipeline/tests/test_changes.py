from threatcity import changes


def ev(i, metric=None, severity="high"):
    return {"id": i, "title": f"t{i}", "metric": metric, "severity": severity}


def test_new_left_moved_and_severity_are_reported():
    before = [ev("a", 100), ev("b"), ev("c", severity="high")]
    after = [ev("a", 140), ev("c", severity="medium"), ev("d")]
    kinds = {(c["type"], c["id"]) for c in changes.diff(before, after)}
    assert kinds == {("moved", "a"), ("left", "b"), ("new", "d"), ("severity", "c")}


def test_small_count_moves_are_ignored():
    assert changes.diff([ev("a", 100)], [ev("a", 101)]) == []


def test_log_keeps_only_recent_refreshes(tmp_path):
    p = tmp_path / "changes.json"
    for n in range(changes.KEEP + 5):
        doc = changes.update(p, [ev("a")], [ev("a")], f"t{n}")
    assert len(doc["refreshes"]) == changes.KEEP
    assert changes.update(p, [], [ev("a")], "x")["refreshes"][-1]["baseline"] is True
