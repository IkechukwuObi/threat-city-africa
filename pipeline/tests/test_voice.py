import json
from datetime import UTC, datetime

from threatcity import voice

A = {"text": "Good evening from Johannesburg.", "voice": "anchor"}
S = {"text": "My verdict is critical.", "voice": "sentinel"}
NOW = datetime(2026, 12, 12, 17, 0, tzinfo=UTC)


def _kokoro(made):
    def synth(text, v):
        made.append((text, v))
        return [0.0] * 10, 24000

    return synth


def _write(path, samples, rate):
    path.write_bytes(b"x")


def test_each_agent_has_its_own_voice_and_clips_are_reused(tmp_path):
    made: list[tuple[str, str]] = []
    out = tmp_path / "audio"
    m = voice.render([A, S], out, _kokoro(made), _write, eng="kokoro", now=NOW)
    assert m["clips"]["anchor"] == {A["text"]: voice.clip_name(A["text"], "anchor")}
    assert m["clips"]["sentinel"] == {S["text"]: voice.clip_name(S["text"], "sentinel")}
    assert len(set(voice.KOKORO[a][0] for a in voice.KOKORO)) == len(voice.KOKORO)
    two = {"text": "Priority two.", "voice": "anchor"}
    voice.render([A, two], out, _kokoro(made), _write, eng="kokoro", now=NOW)
    assert made == [(A["text"], "anchor"), (S["text"], "sentinel"), (two["text"], "anchor")]
    assert {p.name for p in out.glob("*.mp3")} == {voice.clip_name(A["text"]), voice.clip_name(two["text"])}


def test_azure_voices_the_lead_within_todays_share(tmp_path):
    out = tmp_path / "audio"
    az: list[str] = []
    m = voice.render(
        [A, S],
        out,
        _kokoro([]),
        _write,
        eng="azure",
        now=NOW,
        azure_synth=lambda t, v: az.append(t) or b"mp3",
    )
    assert m["engine"] == "azure" and m["accent"] == "en-za"
    u = json.loads((out / "usage.json").read_text())
    assert u["chars"] == len(A["text"]) + len(S["text"]) == u["day_chars"]
    # Today's share used up: new lines fall back to Kokoro, old Azure clips are kept.
    room = voice.allowance(u["chars"], u["day_chars"], NOW)
    (out / "usage.json").write_text(
        json.dumps(
            {
                "month": "2026-12",
                "chars": u["chars"] + room,
                "day": "2026-12-12",
                "day_chars": u["day_chars"] + room,
            }
        )
    )
    new = {"text": "Something new.", "voice": "tracker"}
    m = voice.render([A, new], out, _kokoro([]), _write, eng="azure", now=NOW, azure_synth=lambda t, v: b"no")
    assert m["engine"] == "mixed"
    assert m["clips"]["anchor"][A["text"]] == voice.clip_name(A["text"], "anchor", "azure")
    assert m["clips"]["tracker"][new["text"]] == voice.clip_name(new["text"], "tracker", "kokoro")


def test_allowance_spreads_the_month():
    first = voice.allowance(0, 0, datetime(2026, 12, 1, tzinfo=UTC))
    assert first == voice.AZURE_MONTHLY_BUDGET // 31
    assert voice.allowance(voice.AZURE_MONTHLY_BUDGET, 0, NOW) == 0


def test_old_lines_still_load():
    assert voice.normalise(["Hello."]) == [{"text": "Hello.", "voice": "anchor"}]
    assert voice.normalise([{"text": "x", "voice": "analyst"}])[0]["voice"] == "sentinel"


def test_edge_uses_south_african_english_voices_with_no_pitch_shift(tmp_path):
    ids = {voice.voice_id("edge", a) for a in voice.KOKORO}
    # Clear professional English: the en-ZA voices only, no isiZulu voice reading English.
    assert {i.split("@")[0] for i in ids} == {"en-ZA-LeahNeural", "en-ZA-LukeNeural"}
    assert all("@+0Hz@" in i for i in ids)
    out = tmp_path / "audio"
    m = voice.render([A, S], out, _kokoro([]), _write, eng="edge", now=NOW, azure_synth=lambda t, v: b"mp3")
    assert m["engine"] == "edge" and m["accent"] == "en-za"
    assert voice.missing([A, S], out, "edge") == []


def test_edge_failure_falls_back_to_kokoro(tmp_path):
    def broken(t, v):
        raise RuntimeError("blocked")

    made: list = []
    m = voice.render([A, S], tmp_path, _kokoro(made), _write, eng="edge", now=NOW, azure_synth=broken)
    assert m["engine"] == "kokoro" and len(made) == 2


def test_voice_time_limit_leaves_the_rest_for_the_next_refresh(tmp_path, monkeypatch):
    monkeypatch.setenv("THREATCITY_VOICE_DEADLINE", "1")
    out = tmp_path / "audio"
    m = voice.render([A, S], out, _kokoro([]), _write, eng="edge", now=NOW, azure_synth=lambda t, v: b"mp3")
    assert m["clips"] == {}
    assert len(voice.missing([A, S], out, "edge")) == 2


def test_voices_read_terms_as_plain_english():
    assert voice.spoken("Sev 2: CISA lists CVE-2026-1234") == "Severity 2: Sissa lists C V E 2026, 1234"
    assert voice.spoken("Escalated to L3 on SSH") == "Escalated to Level 3 on S S H"
    assert voice.spoken("the DShield list and DB-IP") == "the D Shield list and D B I P"


def _eleven_on(monkeypatch, *agents):
    monkeypatch.setattr(voice, "ELEVEN", {a: f"id_{a}" for a in agents})


def test_elevenlabs_voices_only_the_agents_that_have_a_voice(tmp_path, monkeypatch):
    _eleven_on(monkeypatch, "anchor")
    out = tmp_path / "audio"
    el: list = []
    m = voice.render(
        [A, S],
        out,
        _kokoro([]),
        _write,
        eng="edge",
        now=NOW,
        azure_synth=lambda t, v: b"edge-mp3",
        eleven_synth=lambda t, v: el.append((t, v)) or b"eleven-mp3",
    )
    assert el == [(A["text"], "anchor")]
    assert m["clips"]["anchor"][A["text"]] == voice.clip_name(A["text"], "anchor", "eleven")
    assert m["clips"]["sentinel"][S["text"]] == voice.clip_name(S["text"], "sentinel", "edge")
    assert m["engine"] == "mixed"
    assert voice.missing([A, S], out, "edge") == []
    u = json.loads((out / "eleven_usage.json").read_text())
    assert u["chars"] == len(A["text"])


def test_elevenlabs_clips_are_reused_not_paid_for_twice(tmp_path, monkeypatch):
    _eleven_on(monkeypatch, "anchor")
    out = tmp_path / "audio"
    el: list = []
    kw = dict(
        eng="edge", now=NOW, azure_synth=lambda t, v: b"e", eleven_synth=lambda t, v: el.append(t) or b"x"
    )
    voice.render([A], out, _kokoro([]), _write, **kw)
    voice.render([A], out, _kokoro([]), _write, **kw)
    assert el == [A["text"]]


def test_elevenlabs_budget_and_failure_hand_lines_to_the_other_voices(tmp_path, monkeypatch):
    _eleven_on(monkeypatch, "anchor")
    out = tmp_path / "audio"
    out.mkdir()
    (out / "eleven_usage.json").write_text(
        json.dumps(
            {"month": "2026-12", "chars": voice.ELEVEN_MONTHLY_BUDGET, "day": "2026-12-12", "day_chars": 0}
        )
    )
    m = voice.render(
        [A],
        out,
        _kokoro([]),
        _write,
        eng="edge",
        now=NOW,
        azure_synth=lambda t, v: b"e",
        eleven_synth=lambda t, v: b"no",
    )
    assert m["clips"]["anchor"][A["text"]] == voice.clip_name(A["text"], "anchor", "edge")

    def broken(t, v):
        raise RuntimeError("quota")

    out2 = tmp_path / "audio2"
    m = voice.render(
        [A],
        out2,
        _kokoro([]),
        _write,
        eng="edge",
        now=NOW,
        azure_synth=lambda t, v: b"e",
        eleven_synth=broken,
    )
    assert m["clips"]["anchor"][A["text"]] == voice.clip_name(A["text"], "anchor", "edge")


def test_without_a_key_or_voice_ids_nothing_changes(tmp_path, monkeypatch):
    monkeypatch.delenv("ELEVENLABS_API_KEY", raising=False)
    _eleven_on(monkeypatch, "anchor")
    m = voice.render(
        [A], tmp_path / "a", _kokoro([]), _write, eng="edge", now=NOW, azure_synth=lambda t, v: b"e"
    )
    assert m["engine"] == "edge"
    monkeypatch.setattr(voice, "ELEVEN", {})
    m = voice.render(
        [A],
        tmp_path / "b",
        _kokoro([]),
        _write,
        eng="edge",
        now=NOW,
        azure_synth=lambda t, v: b"e",
        eleven_synth=lambda t, v: b"x",
    )
    assert m["engine"] == "edge"


def test_older_clip_is_upgraded_to_an_agent_voice_only_while_there_is_room(tmp_path, monkeypatch):
    monkeypatch.setattr(voice, "ELEVEN", {"anchor": "voice-id"})
    (tmp_path / voice.clip_name("Hello there", "anchor", "edge")).write_bytes(b"x")
    line = {"text": "Hello there", "voice": "anchor"}
    assert voice.missing([line], tmp_path, "edge") == []
    assert voice.missing([line], tmp_path, "edge", eleven_room=100) == [line]
    assert voice.missing([line], tmp_path, "edge", eleven_room=5) == []
    (tmp_path / voice.clip_name("Hello there", "anchor", "eleven")).write_bytes(b"x")
    assert voice.missing([line], tmp_path, "edge", eleven_room=100) == []
