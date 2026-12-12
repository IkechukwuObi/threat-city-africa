"""Pre-render the briefing narration as audio clips.

Voice: Kokoro 82M (Apache 2.0) through kokoro-onnx (MIT), British English male voice. There is
no openly licensed South African English voice model yet, so the closest permissive accent is
used and the site credits it. Each line becomes one clip named by a hash of the voice and text,
so unchanged lines are reused between refreshes and stale clips are removed.

Usage: python -m threatcity.voice LINES_JSON OUT_DIR MODEL_DIR
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
from collections.abc import Callable
from pathlib import Path

VOICE = "bm_george"
LANG = "en-gb"
SPEED = 0.94
CREDIT = "Narration voice: Kokoro 82M (Apache 2.0), British English male voice, pre-rendered."

Synth = Callable[[str], tuple[object, int]]
Writer = Callable[[Path, object, int], None]


def clip_name(text: str) -> str:
    return hashlib.sha1(f"{VOICE}|{SPEED}|{text}".encode()).hexdigest()[:16] + ".mp3"


def _kokoro(model_dir: Path) -> Synth:
    from kokoro_onnx import Kokoro

    k = Kokoro(str(model_dir / "kokoro-v1.0.onnx"), str(model_dir / "voices-v1.0.bin"))

    def synth(text: str) -> tuple[object, int]:
        samples, rate = k.create(text, voice=VOICE, speed=SPEED, lang=LANG)
        return samples, rate

    return synth


def _write_mp3(path: Path, samples: object, rate: int) -> None:
    import soundfile as sf

    try:
        sf.write(path, samples, rate, format="MP3", bitrate_mode="VARIABLE", compression_level=0.75)
    except TypeError:
        sf.write(path, samples, rate, format="MP3")


def render(
    lines: list[str],
    out_dir: Path,
    synth: Synth | None = None,
    write: Writer = _write_mp3,
    model_dir: Path | None = None,
) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    clips: dict[str, str] = {}
    made = 0
    for text in lines:
        name = clip_name(text)
        clips[text] = name
        target = out_dir / name
        if target.exists() and target.stat().st_size > 0:
            continue
        if synth is None:
            assert model_dir is not None, "model_dir is needed to load the voice"
            synth = _kokoro(model_dir)
        samples, rate = synth(text)
        write(target, samples, rate)
        made += 1
    keep = set(clips.values())
    removed = 0
    for old in out_dir.glob("*.mp3"):
        if old.name not in keep:
            old.unlink()
            removed += 1
    manifest = {"voice": f"Kokoro {VOICE}", "credit": CREDIT, "clips": clips}
    (out_dir / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")))
    print(f"Voice: {len(clips)} lines, {made} rendered, {removed} removed")
    return manifest


def missing(lines: list[str], out_dir: Path) -> list[str]:
    """Lines that have no rendered clip yet."""
    return [
        t
        for t in lines
        if not (out_dir / clip_name(t)).is_file() or not (out_dir / clip_name(t)).stat().st_size
    ]


def main() -> None:
    if sys.argv[1] == "--check":
        # Cheap pass for every refresh: if every line already has a clip, refresh the manifest
        # without loading the model, and tell the workflow it can skip the voice install.
        lines_path, out_dir = Path(sys.argv[2]), Path(sys.argv[3])
        lines = json.loads(lines_path.read_text())
        todo = missing(lines, out_dir)
        if not todo:
            render(lines, out_dir)
        print(f"Voice: {len(todo)} new lines to render")
        out = os.environ.get("GITHUB_OUTPUT")
        if out:
            with open(out, "a") as f:
                f.write(f"needed={'true' if todo else 'false'}\n")
        return
    lines_path, out_dir, model_dir = (Path(a) for a in sys.argv[1:4])
    lines = json.loads(lines_path.read_text())
    render(lines, out_dir, model_dir=model_dir)


if __name__ == "__main__":
    main()
