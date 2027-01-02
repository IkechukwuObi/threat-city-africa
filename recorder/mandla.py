"""Mandla's listening check for the clip recorder: Whisper base.en (sherpa-onnx, Apache 2.0) hears
each new clip before it is handed back, and a clip that says a name wrong, says "AI" as a word,
holds a long silence or stops early is refused, so it is never stored (Ike, 29 Dec: "you must always
check that the voices are working"). The same rules as the gate used by hand (judge.py)."""

from __future__ import annotations

import re
import tarfile
import urllib.request
from pathlib import Path

ASR_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-whisper-base.en.tar.bz2"
ASR_DIR = Path("/tmp/asr")
UA = "threat-city-pipeline/0.1 (portfolio research project)"

OK = {
    "Thandi": r"\bt(h)?and(i|y|ie|ee)\b", "Themba": r"\bt(h)?emba\b", "Lerato": r"\ble ?r+ato\b", "Sipho": r"\bsee?p(h)?o\b",
    "Kagiso": r"\bka(ch|h|kh)(i|ee|e)s(o|a)\b", "Johan": r"\bjo(h)?an+\b", "Zanele": r"\bzan(e|i)le\b", "Mandla": r"\bmandla\b",
    "Bongani": r"\bbongani\b", "Palesa": r"\b(p|b)al+esa\b", "Tumelo": r"\btumelo\b",
}
BAD = {"Thandi": r"\bt(h)?ond(i|y)\b|\btundi|\btundee", "Kagiso": r"\bkag(u)?is(o|a)\b|\bkaguisa", "Mandla": r"\bmonla\b|\bmondla\b"}
SAY = {"Tahn-dee": "Thandi", "Tem-bah": "Themba", "Leh-rah-toh": "Lerato", "See-po": "Sipho", "Ka-chee-so": "Kagiso",
       "Jo-hahn": "Johan", "Zah-neh-leh": "Zanele", "Mahnd-lah": "Mandla", "Bawn-gah-nee": "Bongani", "Bah-leh-sah": "Palesa",
       "Too-meh-loh": "Tumelo"}

_rec = None


def recognizer():
    global _rec
    if _rec is None:
        import sherpa_onnx

        m = ASR_DIR / "sherpa-onnx-whisper-base.en"
        if not (m / "base.en-tokens.txt").exists():
            ASR_DIR.mkdir(parents=True, exist_ok=True)
            tmp = ASR_DIR / "asr.tar.bz2"
            req = urllib.request.Request(ASR_URL, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
                while chunk := r.read(1 << 20):
                    f.write(chunk)
            with tarfile.open(tmp) as t:
                t.extractall(ASR_DIR, filter="data")
            tmp.unlink()
        _rec = sherpa_onnx.OfflineRecognizer.from_whisper(
            encoder=str(m / "base.en-encoder.int8.onnx"), decoder=str(m / "base.en-decoder.int8.onnx"),
            tokens=str(m / "base.en-tokens.txt"), language="en", task="transcribe", num_threads=2)
    return _rec


def judge(heard: str, said: str, dur: float, gap: float) -> list[str]:
    t = heard.lower()
    probs = []
    # A name is checked whether the line spells it the way Ike asked (Ka-chee-so) or plainly (Kagiso).
    for sp, name in SAY.items():
        if sp in said or re.search(rf"\b{name}\b", said):
            if re.search(BAD.get(name, r"$^"), t):
                probs.append(f"{name} mispronounced")
            elif not re.search(OK[name], t):
                probs.append(f"{name} unclear")
    if "Eh-eye" in said and not re.search(r"\ba\.? ?i\b|\bai\b", t):
        probs.append("A I not as letters")
    if gap > 1.2:
        probs.append(f"{gap:.1f}s gap")
    words = len(re.findall(r"[A-Za-z0-9']+", said))
    got = len(re.findall(r"[A-Za-z0-9']+", heard))
    if words >= 4 and got < 0.6 * words:
        probs.append("ends early or garbled")
    return probs


def check(samples, rate: int, said: str) -> tuple[list[str], str]:
    """Problems Mandla hears in one clip (an empty list passes) and what Whisper heard."""
    import numpy as np

    a = np.asarray(samples, dtype=np.float32)
    if rate != 16000:
        n = int(len(a) * 16000 / rate)
        a = np.interp(np.linspace(0, len(a) - 1, n), np.arange(len(a)), a).astype(np.float32)
    dur = len(a) / 16000
    fr = a[: len(a) // 320 * 320].reshape(-1, 320) if len(a) >= 320 else np.zeros((1, 320), dtype=np.float32)
    loud = np.where(np.sqrt((fr ** 2).mean(1)) > 10 ** (-45 / 20))[0]
    gap = (np.diff(loud).max() - 1) * 0.02 if len(loud) > 1 else 0.0
    rec = recognizer()
    s = rec.create_stream()
    s.accept_waveform(16000, a)
    rec.decode_stream(s)
    heard = s.result.text.strip()
    return judge(heard, said, dur, float(gap)), heard
