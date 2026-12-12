"""Pre-render the briefing narration as audio clips, in two voices.

The anchor reads the headlines; Martin, on the analysis desk, reads what the analyst agents found.

Engines, in order of preference:
1. Azure AI Speech, South African English neural voices (en-ZA Leah for the anchor, en-ZA Luke
   for Martin). Used only when the AZURE_SPEECH_KEY secret is set, and only while this month's
   characters stay under the free tier budget below; otherwise the run falls back to engine 2.
2. Kokoro 82M (Apache 2.0) through kokoro-onnx (MIT). No openly licensed South African English
   voice model exists yet, so this uses British English voices, and the site then prefers a
   South African voice built into the visitor's device when there is one.

Each line becomes one clip named by a hash of the engine, voice and text, so unchanged lines are
reused between refreshes and stale clips are removed.

Usage: python -m threatcity.voice LINES_JSON OUT_DIR MODEL_DIR
       python -m threatcity.voice --check LINES_JSON OUT_DIR
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from collections.abc import Callable
from pathlib import Path

SPEED = 0.94
KOKORO = {"anchor": ("bf_emma", "en-gb"), "analyst": ("bm_george", "en-gb")}
AZURE = {"anchor": "en-ZA-LeahNeural", "analyst": "en-ZA-LukeNeural"}
# The free tier gives 500,000 characters a month; stop short of it so the account never bills.
AZURE_MONTHLY_BUDGET = 450_000
CREDITS = {
    "azure": "Narration voices: Azure AI Speech, South African English (Leah and Luke), pre-rendered.",
    "kokoro": "Narration voices: Kokoro 82M (Apache 2.0), British English, pre-rendered.",
}

Line = dict  # {"text": str, "voice": "anchor" | "analyst"}
Synth = Callable[[str, str], tuple[object, int] | bytes]
Writer = Callable[[Path, object, int], None]


def normalise(raw: list) -> list[Line]:
    """Older lines files were a flat list of strings for one voice."""
    return [{"text": x, "voice": "anchor"} if isinstance(x, str) else x for x in raw]


def engine() -> str:
    return "azure" if os.environ.get("AZURE_SPEECH_KEY") else "kokoro"


def voice_id(eng: str, voice: str) -> str:
    return AZURE[voice] if eng == "azure" else KOKORO[voice][0]


def clip_name(text: str, voice: str = "anchor", eng: str = "kokoro") -> str:
    return hashlib.sha1(f"{eng}|{voice_id(eng, voice)}|{SPEED}|{text}".encode()).hexdigest()[:16] + ".mp3"


def _kokoro(model_dir: Path) -> Synth:
    from kokoro_onnx import Kokoro

    k = Kokoro(str(model_dir / "kokoro-v1.0.onnx"), str(model_dir / "voices-v1.0.bin"))

    def synth(text: str, voice: str) -> tuple[object, int]:
        name, lang = KOKORO[voice]
        samples, rate = k.create(text, voice=name, speed=SPEED, lang=lang)
        return samples, rate

    return synth


def _azure() -> Synth:
    import urllib.request
    from xml.sax.saxutils import escape

    key = os.environ["AZURE_SPEECH_KEY"]
    region = os.environ.get("AZURE_SPEECH_REGION") or "southafricanorth"
    url = f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1"

    def synth(text: str, voice: str) -> bytes:
        ssml = (
            "<speak version='1.0' xml:lang='en-ZA'>"
            f"<voice name='{AZURE[voice]}'><prosody rate='-4%'>{escape(text)}</prosody></voice></speak>"
        )
        req = urllib.request.Request(
            url,
            data=ssml.encode(),
            headers={
                "Ocp-Apim-Subscription-Key": key,
                "Content-Type": "application/ssml+xml",
                "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
                "User-Agent": "threat-city-pipeline/0.1 (portfolio research project)",
            },
        )
        with urllib.request.urlopen(req, timeout=60) as r:
            return r.read()

    return synth


def _usage(out_dir: Path, month: str) -> int:
    p = out_dir / "usage.json"
    try:
        u = json.loads(p.read_text())
        return int(u.get("chars", 0)) if u.get("month") == month else 0
    except (OSError, ValueError):
        return 0


def _write_mp3(path: Path, samples: object, rate: int) -> None:
    import soundfile as sf

    try:
        sf.write(path, samples, rate, format="MP3", bitrate_mode="VARIABLE", compression_level=0.75)
    except TypeError:
        sf.write(path, samples, rate, format="MP3")


def render(
    lines: list[Line],
    out_dir: Path,
    synth: Synth | None = None,
    write: Writer | None = None,
    model_dir: Path | None = None,
    eng: str | None = None,
    month: str | None = None,
) -> dict:
    from datetime import UTC, datetime

    eng = eng or engine()
    month = month or datetime.now(UTC).strftime("%Y-%m")
    out_dir.mkdir(parents=True, exist_ok=True)
    used = _usage(out_dir, month)
    if eng == "azure":
        need = sum(len(x["text"]) for x in missing(lines, out_dir, "azure"))
        if used + need > AZURE_MONTHLY_BUDGET:
            print(f"Voice: Azure budget reached ({used:,} used, {need:,} needed); using Kokoro")
            eng = "kokoro"
    clips: dict[str, dict[str, str]] = {"anchor": {}, "analyst": {}}
    made = 0
    for line in lines:
        text, voice = line["text"], line["voice"]
        name = clip_name(text, voice, eng)
        clips[voice][text] = name
        target = out_dir / name
        if target.exists() and target.stat().st_size > 0:
            continue
        if synth is None:
            if eng == "azure":
                synth = _azure()
            else:
                assert model_dir is not None, "model_dir is needed to load the voice"
                synth = _kokoro(model_dir)
        out = synth(text, voice)
        if isinstance(out, bytes):
            target.write_bytes(out)
        else:
            samples, rate = out
            (write or _write_mp3)(target, samples, rate)
        if eng == "azure":
            used += len(text)
        made += 1
    keep = {n for v in clips.values() for n in v.values()}
    removed = 0
    for old in out_dir.glob("*.mp3"):
        if old.name not in keep:
            old.unlink()
            removed += 1
    manifest = {
        "engine": eng,
        "accent": "en-za" if eng == "azure" else "en-gb",
        "voices": {v: voice_id(eng, v) for v in ("anchor", "analyst")},
        "credit": CREDITS[eng],
        "clips": clips,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")))
    if eng == "azure":
        (out_dir / "usage.json").write_text(json.dumps({"month": month, "chars": used}))
    print(f"Voice [{eng}]: {len(lines)} lines, {made} rendered, {removed} removed")
    return manifest


def missing(lines: list[Line], out_dir: Path, eng: str | None = None) -> list[Line]:
    """Lines that have no rendered clip yet."""
    eng = eng or engine()
    out = []
    for x in lines:
        p = out_dir / clip_name(x["text"], x["voice"], eng)
        if not p.is_file() or not p.stat().st_size:
            out.append(x)
    return out


def main() -> None:
    if sys.argv[1] == "--check":
        # Cheap pass for every refresh: if every line already has a clip, refresh the manifest
        # without loading the model, and tell the workflow it can skip the voice install.
        lines_path, out_dir = Path(sys.argv[2]), Path(sys.argv[3])
        lines = normalise(json.loads(lines_path.read_text()))
        todo = missing(lines, out_dir)
        if not todo:
            render(lines, out_dir)
        print(f"Voice [{engine()}]: {len(todo)} new lines to render")
        out = os.environ.get("GITHUB_OUTPUT")
        if out:
            with open(out, "a") as f:
                f.write(f"needed={'true' if todo else 'false'}\n")
                f.write(f"engine={engine()}\n")
        return
    lines_path, out_dir, model_dir = (Path(a) for a in sys.argv[1:4])
    lines = normalise(json.loads(lines_path.read_text()))
    render(lines, out_dir, model_dir=model_dir)


if __name__ == "__main__":
    main()
