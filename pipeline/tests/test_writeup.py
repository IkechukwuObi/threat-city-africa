import json

from threatcity import writeup


def _events():
    return {
        "headline": ["a"],
        "events": [
            {
                "id": "a",
                "title": "SSH brute force surge from China",
                "severity": "critical",
                "city": "Beijing",
                "country": "China",
                "detail": "1,609 malicious IPs in China were flagged.",
                "analysis": {
                    "signals": [{"agent": "Triage agent", "finding": "Scored 88 (critical)."}],
                    "assessment": "Sustained pressure.",
                    "action": "Block the listed addresses.",
                },
            }
        ],
    }


def test_checks_reject_invented_numbers_and_accept_grounded_notes():
    f = writeup.facts(_events()["events"][0])
    good = "China is pushing 1,609 brute force sources at us, scored 88. Block the listed addresses now."
    assert writeup.validate(good, f) == good
    assert writeup.validate("About 5,000 sources are active. Block them.", f) is None
    assert writeup.validate("- a list item.", f) is None
    assert writeup.validate("See https://example.org for more.", f) is None


def test_run_reuses_notes_and_drops_failures(tmp_path):
    ev, out = tmp_path / "events.json", tmp_path / "writeups.json"
    ev.write_text(json.dumps(_events()))
    calls = []

    def ask(prompt):
        calls.append(prompt)
        return "Scored 88, this is sustained pressure from China. Block the listed addresses."

    first = writeup.run(ev, out, ask=ask)
    assert first["items"]["a"]["text"].startswith("Scored 88")
    writeup.run(ev, out, ask=ask)
    assert len(calls) == 1  # unchanged facts reuse the note
    assert writeup.missing(_events(), json.loads(out.read_text())) == []

    out.unlink()
    dropped = writeup.run(ev, out, ask=lambda p: "There were 99,999 attacks.")
    assert dropped["items"] == {}


def test_tidy_strips_labels_and_keeps_whole_sentences():
    f = writeup.facts(_events()["events"][0])
    keep = "China is pushing 1,609 sources at us. This is sustained pressure. Block the listed addresses."
    raw = f"**Analyst Note:** {keep} Watch for more and"
    assert writeup.validate(raw, f) == keep
    note, why = writeup.check("There were 7 waves. Block them.", f)
    assert note is None and "7" in why


def test_claims_must_come_from_the_findings():
    f = writeup.facts(_events()["events"][0])
    note, why = writeup.check("China's brute force is a significant increase. Block the listed addresses.", f)
    assert note is None and "increase" in why
    note, why = writeup.check(
        "What is happening: sustained pressure from China. Why it matters: it is critical.", f
    )
    assert note == "Sustained pressure from China. It is critical."
    good = "Sustained pressure from China, scored 88 and critical. Block the listed addresses."
    assert writeup.validate(good, f) == good
