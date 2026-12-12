from threatcity import voice


def test_render_reuses_clips_and_drops_stale_ones(tmp_path):
    made: list[str] = []

    def synth(text):
        made.append(text)
        return [0.0] * 10, 24000

    def write(path, samples, rate):
        path.write_bytes(b"x")

    out = tmp_path / "audio"
    m = voice.render(["Good morning from Johannesburg.", "Priority one."], out, synth, write)
    assert set(m["clips"]) == {"Good morning from Johannesburg.", "Priority one."}
    assert len(list(out.glob("*.mp3"))) == 2

    voice.render(["Good morning from Johannesburg.", "Priority two."], out, synth, write)
    assert made == ["Good morning from Johannesburg.", "Priority one.", "Priority two."]
    names = {p.name for p in out.glob("*.mp3")}
    assert names == {voice.clip_name("Good morning from Johannesburg."), voice.clip_name("Priority two.")}
    assert (out / "manifest.json").exists()
