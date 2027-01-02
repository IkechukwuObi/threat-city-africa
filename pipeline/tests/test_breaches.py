"""Breach headlines become findings, one per incident across outlets, and open cases."""

from datetime import UTC, datetime, timedelta

from threatcity import breaches, soc

NOW = datetime(2026, 12, 16, 9, 0, tzinfo=UTC)


def story(outlet, title, sa=True, hours=2, summary=""):
    return {
        "id": f"news-{abs(hash((outlet, title))) % 10**8}",
        "outlet": outlet,
        "title": title,
        "summary": summary,
        "url": f"https://example.org/{abs(hash(title)) % 10**6}",
        "published": (NOW - timedelta(hours=hours)).isoformat(),
        "sa": sa,
    }


def test_the_same_breach_across_outlets_is_one_high_finding():
    items = [
        story("ITWeb", "Acme Retail confirms data breach affecting loyalty customers"),
        story("MyBroadband", "Acme Retail hit by cyberattack, customer data exposed", hours=1),
        story("TechCentral", "Eskom tariffs to rise in April"),
    ]
    found = breaches.build(items, NOW)
    assert len(found) == 1
    f = found[0]
    assert f["kind"] == "breach" and f["severity"] == "high" and f["metric"] == 2
    assert f["organisation"] == "Acme Retail" and f["source_url"].startswith("https://")
    assert "Also reported by" in f["detail"] and f["checks"]["verdict"] == "pass"


def test_a_global_single_report_stays_off_but_a_big_pwned_entry_goes_on():
    items = [
        story("BleepingComputer", "Contoso suffers ransomware attack", sa=False),
        story("Have I Been Pwned", "MegaShop - 12,345,678 breached accounts", sa=False),
    ]
    found = breaches.build(items, NOW)
    assert [f["organisation"] for f in found] == ["MegaShop"]


def test_advice_pieces_are_not_incidents():
    assert not breaches.is_incident(story("ITWeb", "How to stop a ransomware attack?"))


def test_a_breach_finding_opens_a_case_and_a_second_outlet_moves_it():
    one = breaches.build([story("ITWeb", "Acme Retail confirms data breach")], NOW)
    state = soc.update_cases({}, one, NOW)
    c = state[0][0]
    assert c["state"] == "Triaged" and c["severity"] == "medium"
    two = breaches.build(
        [
            story("ITWeb", "Acme Retail confirms data breach"),
            story("News24", "Acme Retail data leak hits customers"),
        ],
        NOW,
    )
    cases, seq, _ = soc.update_cases({"cases": state[0], "seq": state[1]}, two, NOW + timedelta(minutes=15))
    c = cases[0]
    assert (
        c["state"] == "Investigating"
        and "2 outlets now report it" in c["history"][-2]["note"] + c["history"][-1]["note"]
    )
