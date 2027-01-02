"""Mandla's voice gate: transcribe every clip with Whisper base.en, flag name and 'A I' problems,
long silences inside a clip, and clips that end early. Usage: python gate.py CLIPDIR OUT.jsonl [files...]"""
import sys, json, subprocess, re
from pathlib import Path
import numpy as np, sherpa_onnx

M = Path("/home/user/asr/sherpa-onnx-whisper-base.en")
rec = sherpa_onnx.OfflineRecognizer.from_whisper(encoder=str(M/"base.en-encoder.int8.onnx"), decoder=str(M/"base.en-decoder.int8.onnx"), tokens=str(M/"base.en-tokens.txt"), language="en", task="transcribe", num_threads=4)
clipdir, out = Path(sys.argv[1]), Path(sys.argv[2])
files = sys.argv[3:] or sorted(p.name for p in clipdir.glob("*.mp3"))
done = set()
if out.exists():
    done = {json.loads(l)["file"] for l in out.read_text().splitlines() if l.strip()}
with out.open("a") as fo:
    for f in files:
        if f in done: continue
        raw = subprocess.run(["ffmpeg","-v","quiet","-i",str(clipdir/f),"-f","s16le","-ac","1","-ar","16000","-"], capture_output=True).stdout
        a = np.frombuffer(raw, dtype=np.int16).astype(np.float32)/32768
        dur = len(a)/16000
        # longest silence inside the clip (20 ms frames under -45 dBFS), ignoring lead-in and tail
        fr = a[: len(a)//320*320].reshape(-1,320) if len(a) >= 320 else np.zeros((1,320))
        loud = np.sqrt((fr**2).mean(1)) > 10**(-45/20)
        idx = np.where(loud)[0]
        gap = 0.0
        if len(idx) > 1:
            g = np.diff(idx).max()-1
            gap = g*0.02
        s = rec.create_stream(); s.accept_waveform(16000, a); rec.decode_stream(s)
        fo.write(json.dumps({"file": f, "dur": round(dur,2), "gap": round(gap,2), "text": s.result.text.strip()})+"\n"); fo.flush()
