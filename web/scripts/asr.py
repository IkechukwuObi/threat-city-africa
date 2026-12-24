"""Transcribe one short WAV (16 kHz mono) with Whisper base.en through sherpa-onnx (Apache 2.0).
Usage: python asr.py MODEL_DIR FILE.wav   (MODEL_DIR is sherpa-onnx-whisper-base.en)"""
import sys
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf

d = Path(sys.argv[1])
rec = sherpa_onnx.OfflineRecognizer.from_whisper(
    encoder=str(d / "base.en-encoder.int8.onnx"),
    decoder=str(d / "base.en-decoder.int8.onnx"),
    tokens=str(d / "base.en-tokens.txt"),
    language="en",
    task="transcribe",
    num_threads=2,
)
samples, rate = sf.read(sys.argv[2], dtype="float32")
if samples.ndim > 1:
    samples = samples.mean(axis=1)
if len(samples) < rate * 0.2 or float(np.abs(samples).max()) < 1e-3:
    print("")
    sys.exit(0)
s = rec.create_stream()
s.accept_waveform(rate, samples)
rec.decode_stream(s)
print(s.result.text.strip())
