"""Make the desk's voice clips ahead of time, on GitHub's free runners.

Reads voice_jobs.json (written every 15 minutes by the voice-render function on Supabase): the
sentence chunks still without a clip, each with its agent's Kokoro voice, speed and words as said.
Makes each one with Kokoro 82M (Apache 2.0) through kokoro-onnx (MIT), as a small MP3, keeps the
clips still on the desk, and writes the manifest the voice-render function reads.

Usage: python scripts/voice_clips.py MODEL_DIR CLIPS_DIR
CLIPS_DIR holds the clips already on the site (web/public/clips); new clips are added to it and clips no
longer on the desk are removed. Runs for at most VOICE_CLIPS_MINUTES (default 20) minutes.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

URL = "https://zrzcjwnqibgowgodeimx.supabase.co/rest/v1/site_files?select=body&name=eq.voice_jobs.json"
UA = "threat-city-pipeline/0.1 (portfolio research project)"


def publishable_key() -> str:
    """The site's publishable key: made for browsers, read only, already public in the site code."""
    src = (Path(__file__).resolve().parents[1] / "web/lib/live.ts").read_text()
    m = re.search(r"PUBLISHABLE_KEY = '([^']+)'", src)
    if not m:
        sys.exit("publishable key not found in web/lib/live.ts")
    return m.group(1)


def jobs() -> dict:
    local = os.environ.get("VOICE_JOBS_FILE")
    if local:  # a copy of voice_jobs.json, for making clips away from the network
        return json.loads(Path(local).read_text())
    req = urllib.request.Request(URL, headers={"apikey": publishable_key(), "User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as r:
        rows = json.load(r)
    return rows[0]["body"] if rows else {"needed": [], "live_files": []}


def main(model_dir: str, clips_dir: str) -> None:
    out = Path(clips_dir)
    out.mkdir(parents=True, exist_ok=True)
    j = jobs()
    live = set(j.get("live_files") or [])
    needed = [n for n in j.get("needed") or [] if re.fullmatch(r"[a-f0-9]{16}\.mp3", n.get("file", "")) and not (out / n["file"]).exists()]
    print(f"{len(needed)} clips to make, {len(live)} on the desk")
    deadline = time.time() + 60 * float(os.environ.get("VOICE_CLIPS_MINUTES", "20"))
    made = failed = 0
    lexicon: dict[str, str] = j.get("lexicon") or {}
    if needed and (j.get("provider") or "kokoro") == "elevenlabs":
        made, failed = eleven(needed, out, j.get("eleven_model") or "eleven_multilingual_v2", deadline)
    elif needed:
        import soundfile as sf
        from kokoro_onnx import Kokoro
        from kokoro_onnx.tokenizer import Tokenizer

        k = Kokoro(str(Path(model_dir) / "kokoro-v1.0.onnx"), str(Path(model_dir) / "voices-v1.0.bin"))
        tok = Tokenizer()
        wav = Path(os.environ.get("RUNNER_TEMP", "/tmp")) / "clip.wav"
        for n in needed:
            if time.time() > deadline:
                print("out of time; the rest wait for the next run")
                break
            try:
                ph = sounds(n["text"], n["lang"], lexicon, tok)
                if ph:
                    samples, rate = k.create(ph, voice=n["voice"], speed=float(n["speed"]), lang=n["lang"], is_phonemes=True)
                else:
                    samples, rate = k.create(n["text"], voice=n["voice"], speed=float(n["speed"]), lang=n["lang"])
                sf.write(wav, samples, rate)
                subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav), "-ac", "1", "-b:a", "48k", str(out / n["file"])], check=True)
                made += 1
            except Exception as e:  # one bad line must not stop the rest
                failed += 1
                print(f"failed {n['file']} ({n.get('agent')}): {e}")
    # Keep what is still on the desk; drop the rest so the tag stays small.
    removed = 0
    for f in out.glob("*.mp3"):
        if live and f.name not in live:
            f.unlink()
            removed += 1
    files = sorted(f.name for f in out.glob("*.mp3"))
    print(f"made {made}, failed {failed}, removed {removed}, {len(files)} clips kept")
    Path(clips_dir, "..", "files.json").resolve().write_text(json.dumps(files))


def sounds(text: str, lang: str, lexicon: dict[str, str], tok) -> str | None:
    """Kokoro sounds for a line holding South African lexicon words (exact, never guessed); None if it holds none."""
    if not lexicon:
        return None
    keys = sorted(lexicon, key=len, reverse=True)
    parts = re.split(r"\b(" + "|".join(re.escape(k) for k in keys) + r")\b", text)
    if len(parts) == 1:
        return None
    out = ""
    for p in parts:
        if not p:
            continue
        if p in lexicon:
            s = lexicon[p]
            # A name spoken to someone straight after a comma ("Right, Zanele") ran into the word before it
            # and was heard as "writes on Ella" (1 Jan): a longer pause keeps the name whole.
            if out.endswith(","):
                out = out[:-1] + "..."
        elif re.search(r"[A-Za-z0-9]", p):
            s = tok.phonemize(p, lang).strip()
        else:
            out += p.strip()
            continue
        out += (" " if out and not out.endswith(" ") else "") + s
    return out


def eleven(needed: list, out: Path, model: str, deadline: float) -> tuple[int, int]:
    """The ElevenLabs path, used only when the provider switch in web/lib/voices.ts says so."""
    key = os.environ.get("ELEVENLABS_API_KEY")
    if not key:
        print("provider is elevenlabs but ELEVENLABS_API_KEY is not set; nothing made")
        return 0, len(needed)
    made = failed = 0
    for n in needed:
        if time.time() > deadline or not n.get("eleven_id"):
            failed += 0 if time.time() > deadline else 1
            continue
        req = urllib.request.Request(
            f"https://api.elevenlabs.io/v1/text-to-speech/{n['eleven_id']}?output_format=mp3_44100_64",
            data=json.dumps({"text": n["text"], "model_id": model}).encode(),
            headers={"xi-api-key": key, "Content-Type": "application/json", "User-Agent": UA},
        )
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                (out / n["file"]).write_bytes(r.read())
            made += 1
        except Exception as e:
            failed += 1
            print(f"failed {n['file']} ({n.get('agent')}): {e}")
    return made, failed


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
