"""Thandi's clip recorder: makes the desk's missing voice clips with Kokoro 82M (Apache 2.0).

The voice-render function on Supabase's schedule lists the lines still without a clip in
voice_jobs.json, then calls this function with the desk key and the file names to make. This
function makes only lines that are on that list (it reads the list itself, so it can never be used
to say anything else), as small MP3s, and hands them back. voice-render stores them in Supabase
Storage, where the site plays them from.

Before 24 Dec the clips were meant to be made by a GitHub runner that needed a token nobody set, so
the list grew while the job still reported success. This replaces that runner.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import time
import urllib.request
from http.server import BaseHTTPRequestHandler
from pathlib import Path

WAREHOUSE = "https://zrzcjwnqibgowgodeimx.supabase.co"
# Made for browsers, read only, already public in the site code (web/lib/live.ts).
PUBLISHABLE_KEY = "sb_publishable_kSRRt0pal_bZ0KMZX9hQJA_WbPBzZrK"
# SHA-256 of the desk key that the Supabase jobs send; the key itself stays in Supabase.
DESK_KEY_SHA256 = "6aca665362c0b9503206f44d8af22fdd8094f8eb3efc757e6f0c17702331f1fb"
UA = "threat-city-pipeline/0.1 (portfolio research project)"
MODEL_BASE = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
MODEL_DIR = Path(os.environ.get("CLIP_MODEL_DIR", "/tmp/kokoro"))
# Stop starting new clips after this many seconds, so the reply comes back well inside the limit.
BUDGET = float(os.environ.get("CLIP_BUDGET_SECONDS", "40"))
MAX_FILES = 30
# Mandla's listening check on every clip (recorder/mandla.py); off only where Whisper cannot run.
CHECK = os.environ.get("CLIP_CHECK", "1") != "0"
FILE_RE = re.compile(r"[a-f0-9]{16}\.mp3")

_engine = None


def key_ok(given: str | None) -> bool:
    if not given:
        return False
    return hashlib.sha256(given.encode()).hexdigest() == DESK_KEY_SHA256


def fetch(url: str, dest: Path) -> None:
    tmp = dest.with_suffix(".part")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
        while chunk := r.read(1 << 20):
            f.write(chunk)
    tmp.rename(dest)


def engine():
    """Kokoro and its tokenizer, loaded once per warm instance (the model is fetched to /tmp)."""
    global _engine
    if _engine is None:
        from kokoro_onnx import Kokoro
        from kokoro_onnx.tokenizer import Tokenizer

        MODEL_DIR.mkdir(parents=True, exist_ok=True)
        model, voices = MODEL_DIR / "kokoro-v1.0.onnx", MODEL_DIR / "voices-v1.0.bin"
        if not model.exists():
            fetch(f"{MODEL_BASE}/kokoro-v1.0.int8.onnx", model)
        if not voices.exists():
            fetch(f"{MODEL_BASE}/voices-v1.0.bin", voices)
        _engine = (Kokoro(str(model), str(voices)), Tokenizer())
    return _engine


def queued() -> dict:
    url = f"{WAREHOUSE}/rest/v1/site_files?select=body&name=eq.voice_jobs.json"
    req = urllib.request.Request(url, headers={"apikey": PUBLISHABLE_KEY, "User-Agent": UA})
    with urllib.request.urlopen(req, timeout=20) as r:
        rows = json.load(r)
    return rows[0]["body"] if rows else {}


def sounds(text: str, lang: str, lexicon: dict[str, str], tok) -> str | None:
    """Kokoro sounds for a line holding lexicon words (exact, never guessed); None if it holds none.
    The same rule as scripts/voice_clips.py."""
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


def mp3(samples, rate: int) -> bytes:
    import lameenc
    import numpy as np

    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype(np.int16).tobytes()
    enc = lameenc.Encoder()
    enc.set_bit_rate(48)
    enc.set_in_sample_rate(int(rate))
    enc.set_channels(1)
    enc.set_quality(5)
    return enc.encode(pcm) + enc.flush()


def make(files: list[str]) -> dict:
    start = time.time()
    jobs = queued()
    if (jobs.get("provider") or "kokoro") != "kokoro":
        return {"made": [], "failed": [], "skipped": files, "note": "provider is not kokoro"}
    lexicon = jobs.get("lexicon") or {}
    by_file = {n.get("file"): n for n in jobs.get("needed") or []}
    want = [f for f in files if f in by_file][:MAX_FILES]
    made, failed, skipped = [], [], [f for f in files if f not in by_file]
    if not want:
        return {"made": made, "failed": failed, "skipped": skipped}
    k, tok = engine()
    for i, f in enumerate(want):
        if time.time() - start > BUDGET:
            skipped += want[i:]
            break
        n = by_file[f]
        try:
            ph = sounds(n["text"], n["lang"], lexicon, tok)
            if ph:
                samples, rate = k.create(ph, voice=n["voice"], speed=float(n["speed"]), lang=n["lang"], is_phonemes=True)
            else:
                samples, rate = k.create(n["text"], voice=n["voice"], speed=float(n["speed"]), lang=n["lang"])
            # Mandla listens before the clip leaves: a wrong name is refused, never stored.
            if CHECK:
                import mandla

                probs, heard = mandla.check(samples, rate, n["text"])
                if probs:
                    failed.append({"file": f, "error": "Mandla: " + "; ".join(probs), "heard": heard[:160]})
                    continue
            made.append({"file": f, "mp3": base64.b64encode(mp3(samples, rate)).decode()})
        except Exception as e:  # one bad line must not stop the rest
            failed.append({"file": f, "error": str(e)[:160]})
    return {"made": made, "failed": failed, "skipped": skipped, "seconds": round(time.time() - start, 1)}


class handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        # A health check for the host and for voice-render: says whether the voices are loaded.
        self._send(200, {"ok": True, "voices_loaded": _engine is not None})

    def do_POST(self) -> None:
        if not key_ok(self.headers.get("x-desk-key")):
            self._send(403, {"error": "forbidden"})
            return
        try:
            length = min(int(self.headers.get("Content-Length") or 0), 20000)
            body = json.loads(self.rfile.read(length) or b"{}")
            files = [f for f in body.get("files") or [] if isinstance(f, str) and FILE_RE.fullmatch(f)]
            self._send(200, make(files))
        except Exception as e:
            self._send(500, {"error": str(e)[:200]})
