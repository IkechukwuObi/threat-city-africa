import json
from datetime import UTC, datetime, timedelta

from threatcity import desk, roster, run
from threatcity.feeds import news

NOW = datetime(2026, 12, 12, 17, 0, tzinfo=UTC)

RSS = f"""<?xml version="1.0"?><rss><channel>
<item><title>Ransomware hits a Gauteng municipality</title><link>https://example.co.za/a</link>
<pubDate>{(NOW - timedelta(hours=2)).strftime("%a, %d %b %Y %H:%M:%S +0000")}</pubDate>
<description>&lt;p&gt;Systems were encrypted.&lt;/p&gt;</description></item>
<item><title>New phone launched</title><link>https://example.co.za/b</link>
<pubDate>{(NOW - timedelta(hours=1)).strftime("%a, %d %b %Y %H:%M:%S +0000")}</pubDate></item>
<item><title>Old breach story</title><link>https://example.co.za/c</link>
<pubDate>{(NOW - timedelta(days=5)).strftime("%a, %d %b %Y %H:%M:%S +0000")}</pubDate></item>
<item><title>Insecure link breach</title><link>http://example.co.za/d</link>
<pubDate>{NOW.strftime("%a, %d %b %Y %H:%M:%S +0000")}</pubDate></item>
</channel></rss>"""


def test_news_keeps_recent_security_stories_with_safe_links():
    items = news.parse(RSS, "Local outlet", "local", True, NOW)
    # The general news item and the old one drop out; general feeds keep security stories only.
    assert [i["title"] for i in items] == ["Ransomware hits a Gauteng municipality"]
    it = items[0]
    assert it["sa"] and it["topic"] == "Ransomware" and it["summary"] == "Systems were encrypted."
    assert it["url"].startswith("https://")
    assert it["sa_confidence"] == "high" and not it["official"]


def test_news_tags_how_sure_it_is_south_african():
    assert news.sa_confidence("official", "Notice on security compromises") == "certain"
    assert news.sa_confidence("local", "Breach at a Cape Town firm") == "high"
    assert news.sa_confidence("local", "Global chip shortage hits phones") == "low"
    assert news.sa_confidence("world", "Ransomware gang hits US hospital") == "none"
    # Official notices stay longer than wire stories.
    old = RSS.replace("Old breach story", "Old breach notice")
    kept = news.parse(old, "SABRIC", "official", True, NOW, keep_hours=24 * 45)
    assert "Old breach notice" in [i["title"] for i in kept]
    assert all(i["sa_confidence"] == "certain" and i["official"] for i in kept)


def test_news_rank_puts_south_africa_first_and_dedupes():
    mk = lambda t, sa, h: {"title": t, "sa": sa, "published": (NOW - timedelta(hours=h)).isoformat()}  # noqa: E731
    out = news.rank([mk("World A", False, 1), mk("Local B", True, 5), mk("World A", False, 2)], NOW)
    assert [o["title"] for o in out] == ["Local B", "World A"]


def test_desk_loops_critical_and_high_with_cited_lines(tmp_path):
    run.run("sample", out_dir=tmp_path / "data", lake_dir=tmp_path / "lake", now=NOW)
    d = json.loads((tmp_path / "data" / "desk.json").read_text())
    ids = {r["id"] for r in d["roster"]}
    assert ids == set(roster.BY_ID)
    findings = [s for s in d["segments"] if s["kind"] == "finding"]
    assert findings and len(findings) <= desk.MAX_FINDINGS
    sev = [s["severity"] for s in findings]
    assert sev == sorted(sev, key=["critical", "high", "medium"].index)
    if sum(1 for x in sev if x in ("critical", "high")) >= desk.MIN_SEGMENTS:
        assert set(sev) <= {"critical", "high"}
    for s in findings:
        # The SOC Lead speaks only on Sev 1 and Sev 2; below that triage opens the case.
        lead = s["lines"][0]["agent"]
        assert lead == ("anchor" if s["severity"] in ("critical", "high") else "sentinel")
        for line in s["lines"]:
            assert line["agent"] in ids and line["text"].strip()
            assert "cite" not in line or line["cite"]["url"].startswith("https://")
        assert any("cite" in line for line in s["lines"])


def test_desk_wording_rotates_between_refreshes():
    e = {
        "id": "wave-cn-mail",
        "kind": "wave",
        "severity": "high",
        "score": 70,
        "title": "Mail abuse from China",
        "country": "China",
        "iso2": "CN",
        "category": "Mail abuse",
        "metric": 60,
        "source_name": "List",
        "source_url": "https://example.org/list",
        "observed_at": NOW.isoformat(),
        "analysis": {},
    }
    texts = {desk.finding_lines(e, None, c, False, NOW)[1]["text"] for c in range(6)}
    assert len(texts) > 1
    assert "China, China" not in desk.finding_lines(e, None, 0, False, NOW)[0]["text"]


def test_news_segments_interleave_and_cite_the_report():
    n = {
        "id": "news-1",
        "title": "Bank warns of SIM swap scam",
        "outlet": "Local",
        "url": "https://x.co.za/1",
        "published": (NOW - timedelta(hours=3)).isoformat(),
        "sa": True,
        "topic": "Scam and fraud",
    }
    events = {
        "events": [
            {
                "id": f"e{i}",
                "kind": "wave",
                "severity": "critical",
                "score": 90 - i,
                "title": f"T{i}",
                "country": "Brazil",
                "iso2": "BR",
                "category": "Scanning",
                "metric": 10,
                "source_name": "L",
                "source_url": "https://l.org",
                "observed_at": NOW.isoformat(),
                "analysis": {},
            }
            for i in range(6)
        ]
    }
    d = desk.build(events, [n], {"cases": []}, NOW)
    kinds = [s["kind"] for s in d["segments"]]
    assert kinds[:3] == ["finding", "finding", "news"]
    story = d["segments"][2]
    assert story["lines"][0]["agent"] == "lookout" and story["lines"][0]["cite"]["url"] == n["url"]
    assert "3 hours ago" in story["lines"][0]["text"]


def test_desk_ai_keeps_only_checked_lines(tmp_path):
    from threatcity import desk_ai

    seg = {
        "id": "e1",
        "kind": "finding",
        "severity": "critical",
        "title": "Mail abuse from China",
        "place": "China",
        "lines": [
            {
                "agent": "anchor",
                "text": "Breaking. Mail abuse from China.",
                "cite": {"label": "L", "url": "https://l.org"},
            },
            {
                "agent": "sentinel",
                "text": "Critical: 60 malicious addresses from China.",
                "cite": {"label": "L", "url": "https://l.org"},
            },
            {"agent": "marshal", "text": "Block these senders at the gateway."},
        ],
    }
    seg["facts_key"] = desk.facts_key(seg)
    d = {"generated_at": NOW.isoformat(), "segments": [seg]}
    p, c = tmp_path / "desk.json", tmp_path / "cache.json"
    p.write_text(json.dumps(d))
    event = {
        "id": "e1",
        "kind": "wave",
        "severity": "critical",
        "score": 90,
        "title": "Mail abuse from China",
        "category": "Mail abuse",
        "country": "China",
        "metric": 60,
        "source_url": "https://l.org",
        "observed_at": NOW.isoformat(),
    }
    (tmp_path / "events.json").write_text(json.dumps({"events": [event]}))
    answer = {
        "lines": [
            {"agent": "anchor", "text": "We open on China, where mail abuse is the story right now."},
            {
                "agent": "sentinel",
                "text": "I count 75 addresses, so it stays critical.",
            },  # number not in the facts
            {
                "agent": "marshal",
                "text": "Acme Bank should block these senders at the gateway.",
            },  # invented name
        ]
    }
    out = desk_ai.run(p, c, ask=lambda _prompt, *_: json.dumps(answer))
    lines = out["segments"][0]["lines"]
    assert lines[0]["text"].startswith("We open on China") and lines[0]["cite"]["url"] == "https://l.org"
    assert lines[1]["text"] == "Critical: 60 malicious addresses from China."
    assert lines[2]["text"] == "Block these senders at the gateway."
    assert out["segments"][0]["fresh"] and out["ai"]["segments"] == 1
    # Cached for this refresh: no second model call, same result.
    again = desk_ai.run(p, c, ask=lambda _prompt, *_: (_ for _ in ()).throw(AssertionError("called")))
    assert again["segments"][0]["lines"][0]["text"] == lines[0]["text"]


def test_desk_ai_never_repeats_a_recent_line(tmp_path):
    from threatcity import desk_ai

    seg = {
        "id": "e1",
        "kind": "finding",
        "severity": "critical",
        "title": "Mail abuse from China",
        "place": "China",
        "lines": [
            {
                "agent": "anchor",
                "text": "Breaking. Mail abuse from China, 60 addresses.",
                "cite": {"label": "L", "url": "https://l.org"},
            }
        ],
    }
    seg["facts_key"] = desk.facts_key(seg)
    p, c = tmp_path / "desk.json", tmp_path / "cache.json"
    p.write_text(json.dumps({"generated_at": NOW.isoformat(), "segments": [seg]}))
    event = {
        "id": "e1",
        "kind": "wave",
        "severity": "critical",
        "score": 90,
        "title": "Mail abuse from China",
        "category": "Mail abuse",
        "country": "China",
        "metric": 60,
        "source_url": "https://l.org",
        "observed_at": NOW.isoformat(),
    }
    (tmp_path / "events.json").write_text(json.dumps({"events": [event]}))
    old = "We open on China, where mail abuse is the story right now."
    c.write_text(json.dumps({"entries": {}, "history": [{"segment": "e1", "at": "x", "text": old}]}))
    tries = []

    def ask(prompt, *_):
        tries.append(prompt)
        if len(tries) == 1:  # the model repeats itself first
            return json.dumps({"lines": [{"agent": "anchor", "notes": ["Sixty addresses."], "text": old}]})
        return json.dumps(
            {
                "lines": [
                    {
                        "agent": "anchor",
                        "notes": ["Counted 60 addresses from China."],
                        "text": "China leads tonight: 60 addresses sending mail abuse.",
                    }
                ]
            }
        )

    out = desk_ai.run(p, c, ask=ask)
    line = out["segments"][0]["lines"][0]
    assert len(tries) == 2 and "rejected: too close" in tries[1]
    assert line["text"].startswith("China leads tonight") and line["notes"] == [
        "Counted 60 addresses from China."
    ]
    assert out["ai_eval"]["repeats_blocked"] == 1
    assert json.loads(c.read_text())["history"][-1]["text"] == line["text"]
    assert desk_ai.similarity(old, old) == 1.0 and desk_ai.similarity(old, line["text"]) < desk_ai.TOO_CLOSE


def _event(**kw):
    e = {
        "id": "wave-cn-mail",
        "kind": "wave",
        "severity": "high",
        "score": 71.0,
        "title": "Mail abuse surge from China",
        "category": "Mail abuse",
        "country": "China",
        "metric": 1234,
        "source_name": "blocklist.de mail list",
        "source_url": "https://lists.blocklist.de/lists/mail.txt",
        "observed_at": NOW.isoformat(),
        "analysis": {
            "anomaly": {"value": 1500, "median": 1000, "points": 10, "z": 2.4, "state": "spike"},
            "behaviour": {"sources": 1234, "multi_vector": 600},
            "za_sources": 12,
        },
    }
    e.update(kw)
    return e


def test_auditor_passes_every_template_line(tmp_path):
    run.run("sample", out_dir=tmp_path / "data", lake_dir=tmp_path / "lake", now=NOW)
    d = json.loads((tmp_path / "data" / "desk.json").read_text())
    a = d["audit"]
    assert a["struck"] == 0, a["reasons"]
    assert a["checked"] == sum(len(s["lines"]) for s in d["segments"]) and a["sources"] >= 1
    assert all(s["verified"] for s in d["segments"])
    assert a["line"]["agent"] == "auditor" and "Every one traced back" in a["line"]["text"]


def test_auditor_strikes_untraceable_lines():
    from threatcity import verify

    e = _event()
    seg = {
        "id": e["id"],
        "kind": "finding",
        "event_id": e["id"],
        "severity": "high",
        "title": e["title"],
        "place": "China",
        "lines": desk.finding_lines(e, None, 1, True, NOW),
    }
    url = e["source_url"]
    seg["lines"] += [
        {"agent": "sentinel", "text": "I count 9,999 addresses.", "cite": {"label": "x", "url": url}},
        {"agent": "profiler", "text": "This looks like Lazarus Group at work."},
        {"agent": "seismograph", "text": "It is clearly declining.", "cite": {"label": "x", "url": url}},
        {"agent": "marshal", "text": "Block them.", "cite": {"label": "x", "url": "https://evil.example"}},
    ]
    story = {
        "id": "news-1",
        "title": "Capitec warns of SMS scam",
        "summary": "Customers in Gauteng targeted.",
        "outlet": "MyBroadband",
        "url": "https://mybroadband.co.za/x",
        "published": (NOW - timedelta(hours=3)).isoformat(),
        "topic": "Scam and fraud",
        "sa": True,
        "sa_confidence": "high",
    }
    nseg = {"id": "news-1", "kind": "news", "title": story["title"], "lines": desk.news_lines(story, 1, NOW)}
    ghost = {"id": "news-ghost", "kind": "news", "title": "x", "lines": [{"agent": "lookout", "text": "Hi."}]}
    d = {"segments": [seg, nseg, ghost]}
    a = verify.run(d, {"events": [e]}, [story], {}, NOW)
    reasons = " ".join(a["reasons"])
    assert a["struck"] == 5
    assert "9999" in reasons and "Lazarus" in reasons and "declining" in reasons
    assert "not this item's source" in reasons and "no fetched record" in reasons
    assert [s["id"] for s in d["segments"]] == [e["id"], "news-1"]
    assert "I struck 5" in a["line"]["text"]


def test_auditor_restores_template_when_model_line_fails():
    from threatcity import verify

    e = _event()
    line = {"agent": "sentinel", "text": "Rated high on 1,234 addresses.", "was": "My call is high."}
    bad = {"agent": "marshal", "text": "Acme Bank must act.", "was": "Block these senders at the gateway."}
    seg = {
        "id": e["id"],
        "kind": "finding",
        "event_id": e["id"],
        "title": e["title"],
        "fresh": True,
        "lines": [{"agent": "anchor", "text": "Mail abuse surge from China."}, line, bad],
    }
    d = {"segments": [seg]}
    a = verify.run(d, {"events": [e]}, [], {}, NOW)
    texts = [x["text"] for x in d["segments"][0]["lines"]]
    assert texts[1] == "Rated high on 1,234 addresses." and texts[2] == "Block these senders at the gateway."
    assert a["restored"] == 1 and a["struck"] == 0 and d["segments"][0]["fresh"]
    assert not any("was" in x for x in d["segments"][0]["lines"])


def test_ops_panel_records_latency_cost_evals_and_failures(tmp_path, monkeypatch):
    from threatcity import ops

    run.run("sample", out_dir=tmp_path / "data", lake_dir=tmp_path / "lake", now=NOW)
    monkeypatch.setenv("GITHUB_RUN_ID", "42")
    monkeypatch.setenv("GITHUB_RUN_ATTEMPT", "2")
    t = lambda m: (NOW - timedelta(minutes=m)).isoformat().replace("+00:00", "Z")  # noqa: E731
    fake = {
        "actions/runs/42": {"run_started_at": t(6)},
        "actions/runs/42/attempts/2/jobs": {
            "jobs": [
                {
                    "steps": [
                        {
                            "name": "Set up job",
                            "started_at": t(6),
                            "completed_at": t(6),
                            "conclusion": "success",
                        },
                        {
                            "name": "Run pipeline",
                            "started_at": t(5),
                            "completed_at": t(3),
                            "conclusion": "success",
                        },
                    ]
                }
            ]
        },
        "actions/workflows/pipeline.yml/runs?per_page=40": {
            "workflow_runs": [
                {
                    "id": 41,
                    "run_attempt": 1,
                    "run_started_at": t(30),
                    "updated_at": t(25),
                    "conclusion": "failure",
                },
                {"id": 42, "run_attempt": 2, "run_started_at": t(6), "updated_at": t(1), "conclusion": None},
            ]
        },
    }
    monkeypatch.setattr(ops, "_api", lambda path: fake.get(path))
    out = ops.build(tmp_path / "data", now=NOW)
    assert out["current"]["seconds"] == 360.0 and out["current"]["attempt"] == 2
    assert [s["name"] for s in out["current"]["steps"]] == ["Run pipeline"]
    assert out["latency"]["steps"][0]["median_seconds"] == 120.0
    assert out["reliability"] == {**out["reliability"], "runs_24h": 2, "failed_24h": 1, "retried_24h": 1}
    assert out["cost"]["per_refresh_usd"] == 0 and all(x["usd"] == 0 for x in out["cost"]["lines"])
    assert out["evals"]["auditor"]["pass_rate"] == 1.0
    assert json.loads((tmp_path / "data" / "ops.json").read_text())["runs"][-1]["run_id"] == 42


def test_dedupe_never_repeats_a_line():
    from threatcity.desk import _norm, dedupe

    def seg(i, t):
        return {
            "title": f"Product {i} under active exploitation",
            "lines": [
                {"agent": "sentinel", "text": f"Headline {i}."},
                {"agent": "marshal", "text": t},
                {"agent": "tracker", "text": "Same local line."},
            ],
        }

    desk = {"segments": [seg(1, "Patch now."), seg(2, "Patch now."), seg(3, "Patch now.")]}
    dedupe(desk, {_norm("Heard before.")})
    texts = [_norm(ln["text"]) for s in desk["segments"] for ln in s["lines"]]
    assert len(texts) == len(set(texts))
    assert all(s["lines"][0]["text"].startswith("Headline") for s in desk["segments"])
    # a line aired on an earlier refresh does not go out again
    lines = [{"agent": "a", "text": "Top."}, {"agent": "lookout", "text": "Heard before."}]
    desk2 = {"segments": [{"title": "X", "lines": lines}]}
    dedupe(desk2, {_norm("Heard before.")})
    assert [ln["text"] for ln in desk2["segments"][0]["lines"]] == ["Top."]


def test_model_time_limit_stops_new_calls(monkeypatch):
    import time

    import pytest

    from threatcity import writeup

    monkeypatch.delenv("THREATCITY_AI_DEADLINE", raising=False)
    assert writeup.time_left() == float("inf")
    monkeypatch.setenv("THREATCITY_AI_DEADLINE", str(int(time.time()) + 100))
    assert 80 < writeup.budget(240) <= 100
    monkeypatch.setenv("THREATCITY_AI_DEADLINE", str(int(time.time()) + 5))
    with pytest.raises(OSError):
        writeup.budget(240)


def test_case_thread_tells_the_story_in_order_with_why():
    from threatcity import socops

    c = {
        "id": "TC-1",
        "severity": "medium",
        "state": "Monitoring",
        "opened_at": "2026-12-12T11:00:00+00:00",
        "updated_at": "2026-12-13T08:15:00+00:00",
        "place": "Gauteng",
        "history": [
            {"at": "2026-12-12T11:00:00+00:00", "agent": "Zanele", "state": "New", "note": "Case opened."},
            {
                "at": "2026-12-12T11:00:00+00:00",
                "agent": "Kagiso",
                "state": "Triaged",
                "note": "Scored 86, critical.",
            },
            {
                "at": "2026-12-12T11:00:00+00:00",
                "agent": "Johan",
                "state": "Response recommended",
                "note": "Critical, so escalated straight to response.",
            },
            {"at": "2026-12-12T11:05:00+00:00", "agent": "Zanele", "state": "Monitoring", "note": "Watching."},
            {
                "at": "2026-12-12T20:15:00+00:00",
                "agent": "Kagiso",
                "state": "Monitoring",
                "note": "Severity changed from critical to medium.",
                "why": "The count of listed addresses went from 300 to 107.",
            },
        ],
        "playbook": {"name": "PB-HOME-01", "steps": ["Share totals with the CSIRT."]},
    }
    e = {
        "kind": "home",
        "metric": 107,
        "region": "Gauteng",
        "precision": "province",
        "checks": {"verdict": "pass", "passed": 9, "total": 9, "sources": ["X"]},
    }
    t = socops.thread(c, e)
    assert [r["at"] for r in t] == sorted(r["at"] for r in t)
    assert t[0]["text"].startswith("What happened: South African") and "107 this refresh" in t[0]["text"]
    assert t[0]["title"] == "Case Manager, Zanele"
    change = next(r for r in t if r["kind"] == "change")
    assert (
        change["text"].startswith("I lowered it from critical to medium.") and "300 to 107" in change["text"]
    )
    assert any("not where anyone was attacked" in r["text"] for r in t)
    assert not any(r["text"].startswith("Status:") for r in t)
    assert t[-1]["kind"] == "latest"


def test_long_case_story_starts_where_it_got_serious():
    from threatcity import socops

    flips = ["medium", "low", "medium", "low", "high", "medium"]
    hist = [{"at": "2026-12-12T10:00:00+00:00", "agent": "Zanele", "state": "New", "note": "Opened."}]
    prev = "low"
    for i, s in enumerate(flips):
        hist.append(
            {
                "at": f"2026-12-12T{11 + i:02d}:00:00+00:00",
                "agent": "Kagiso",
                "state": "Monitoring",
                "note": f"Severity changed from {prev} to {s}.",
            }
        )
        prev = s
    t = socops.thread(
        {"history": hist, "opened_at": hist[0]["at"]}, {"kind": "network", "metric": 5, "country": "X"}
    )
    changes = [r for r in t if r["kind"] == "change"]
    assert len(changes) == 2 and changes[0]["text"].startswith("I raised it from low to high")
    assert any("The story picks up from there" in r["text"] for r in t)


def test_threat_intel_and_triage_disagree_and_the_soc_manager_rules():
    from threatcity import socops

    c = {"severity": "high"}
    e = {"severity": "high", "score": 84, "kind": "wave", "checks": {"sources": ["blocklist.de"]}}
    d = socops.disagreement(c, e)
    assert [x["agent"] for x in d] == ["Lerato", "Kagiso", "Thandi"]
    assert d[-1]["text"].startswith("Ruling: we go with the lower view")
    # Close views, or a medium finding, raise no argument.
    assert socops.disagreement(c, {**e, "score": 60}) == []
    assert socops.disagreement({"severity": "medium"}, {**e, "severity": "medium"}) == []


def test_case_story_links_its_raw_feed_item():
    from threatcity import socops

    c = {"opened_at": "2026-12-12T10:00:00+00:00", "history": []}
    e = {
        "kind": "exploited",
        "title": "X under active exploitation",
        "cve": "CVE-2026-1",
        "observed_at": "2026-12-12T10:00:00+00:00",
    }
    t = socops.thread(c, e)
    assert t[0]["cite"]["url"] == "https://nvd.nist.gov/vuln/detail/CVE-2026-1"


def test_moved_line_reads_naturally():
    from threatcity.socops import _moved_line

    assert _moved_line("22:15", "22:15", 1) == "At 22:15 the severity moved once as the numbers changed. The story picks up from there."
    assert "Between 20:00 and 22:15 the severity moved twice" in _moved_line("20:00", "22:15", 2)
    assert "moved 4 times" in _moved_line("20:00", "22:15", 4)
