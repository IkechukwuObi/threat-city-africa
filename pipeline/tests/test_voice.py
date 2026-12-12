import json

from threatcity import voice

A = {"text": "Good morning from Johannesburg.", "voice": "anchor"}
M = {"text": "My read: this is a genuine spike.", "voice": "analyst"}


def test_render_two_voices_reuses_clips_and_drops_stale_ones(tmp_path):
    made: list[tuple[str, str]] = []

    def synth(text, v):
        made.append((text, v))
        return [0.0] * 10, 24000

    def write(path, samples, rate):
        path.write_bytes(b"x")

    out = tmp_path / "audio"
    m = voice.render([A, M], out, synth, write, eng="kokoro")
    assert m["clips"]["anchor"] == {A["text"]: voice.clip_name(A["text"], "anchor")}
    assert m["clips"]["analyst"] == {M["text"]: voice.clip_name(M["text"], "analyst")}
    assert m["accent"] == "en-gb"
    two = {"text": "Priority two.", "voice": "anchor"}
    voice.render([A, two], out, synth, write, eng="kokoro")
    assert made == [(A["text"], "anchor"), (M["text"], "analyst"), (two["text"], "anchor")]
    assert {p.name for p in out.glob("*.mp3")} == {voice.clip_name(A["text"]), voice.clip_name(two["text"])}


def test_azure_clips_are_south_african_and_stay_in_budget(tmp_path, monkeypatch):
    out = tmp_path / "audio"
    m = voice.render([A, M], out, lambda t, v: b"mp3", eng="azure", month="2026-12")
    assert m["accent"] == "en-za" and m["voices"]["analyst"] == "en-ZA-LukeNeural"
    assert json.loads((out / "usage.json").read_text())["chars"] == len(A["text"]) + len(M["text"])
    (out / "usage.json").write_text(json.dumps({"month": "2026-12", "chars": voice.AZURE_MONTHLY_BUDGET}))
    new = {"text": "Something new.", "voice": "anchor"}
    m = voice.render(
        [new],
        out,
        lambda t, v: ([0.0], 24000),
        lambda p, s, r: p.write_bytes(b"x"),
        eng="azure",
        month="2026-12",
    )
    assert m["engine"] == "kokoro"


def test_old_flat_lines_still_load():
    assert voice.normalise(["Hello."]) == [{"text": "Hello.", "voice": "anchor"}]
