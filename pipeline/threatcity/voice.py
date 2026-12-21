"""Pre-render the desk's narration as audio clips, one voice per agent.

Every agent on the desk has its own voice (see roster.py), so a listener can tell Thandi from
Kagiso or Bongani without looking.

Engines:
0. ElevenLabs, only for agents that have a voice id in eleven_voices.json and only while the
ELEVENLABS_API_KEY secret is set. It is kept inside a monthly character budget (spread over the
days left in the month, like Azure); anything over budget, or any failure, falls through to the
engines below, so a missing key or an empty voice list changes nothing.
1. Azure AI Speech, South African English neural voices (en-ZA Leah and Luke, and the isiZulu
   voices Thando and Themba reading English, with no pitch shifts). Used only when the AZURE_SPEECH_KEY secret is set, and kept inside the free tier:
   the month's allowance is spread over the days left in the month, the lead of the queue is
   voiced first, and whatever is over today's share falls back to engine 2. The free tier cannot
   bill, and this keeps it from running out early in the month.
2. Microsoft Edge read-aloud voices through edge-tts (LGPL), the same South African English neural
   voices (Leah and Luke) and isiZulu voices (Thando and Themba) with no account and no key, all at
   their natural pitch. The
   service behind it is unofficial and could stop answering, so any failure falls back to engine 3.
3. Kokoro 82M (Apache 2.0) through kokoro-onnx (MIT), a distinct English voice per agent. No
   openly licensed South African English voice model exists yet.

Each line becomes one clip named by a hash of the engine, voice and text, so unchanged lines are
reused between refreshes and stale clips are removed. The clips live on the repository's audio
branch, which keeps one commit only, so the main branch never fills up with audio.

Usage: python -m threatcity.voice LINES_JSON OUT_DIR MODEL_DIR
       python -m threatcity.voice --check LINES_JSON OUT_DIR
"""

from __future__ import annotations

import calendar
import hashlib
import json
import os
import re
import sys
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

from .roster import ROSTER

SPEED = 0.94
KOKORO = {r[0]: (r[4], r[5]) for r in ROSTER}
AZURE = {r[0]: (r[6], r[7]) for r in ROSTER}
# Lines files written before the desk had a voice per agent.
ALIAS = {"analyst": "sentinel"}
# The free tier gives 500,000 characters a month; stop short of it so it never runs dry.
AZURE_MONTHLY_BUDGET = 450_000
# ElevenLabs. Flash v2.5 costs about 0.2 credits a character (812 characters billed 163 credits in
# the dashboard), and the API key is capped at 20,000 credits in ElevenLabs itself, about 100,000
# characters. This budget (characters) keeps the pipeline at 60% of that cap.
ELEVEN_MONTHLY_BUDGET = 60_000
ELEVEN_MODEL = os.environ.get("ELEVENLABS_MODEL") or "eleven_flash_v2_5"
ELEVEN_FILE = Path(__file__).with_name("eleven_voices.json")


def eleven_voices() -> dict[str, str]:
    """Agent id -> ElevenLabs voice id, from eleven_voices.json. Blank entries are ignored."""
    try:
        raw = json.loads(ELEVEN_FILE.read_text())
    except (OSError, ValueError):
        return {}
    return {a: v.strip() for a, v in raw.items() if a in KOKORO and isinstance(v, str) and v.strip()}


# ElevenLabs was removed on 19 Dec 2026: the voices are open source now (Kokoro 82M in the browser).
# Nothing fills this, so the ElevenLabs engine below never runs; it stays only for the old tests.
ELEVEN: dict[str, str] = {}
# The isiZulu voices read English lines; if one cannot read a line, the South African English
# voice of the same register reads it, so the line is still in a South African voice.
ZU_STANDIN = {"zu-ZA-ThandoNeural": "en-ZA-LeahNeural", "zu-ZA-ThembaNeural": "en-ZA-LukeNeural"}


def _letters(m: re.Match) -> str:
    return " ".join(m.group(1)) + ("'s" if m.group(2) else "")


# How the voices say the desk's terms: the caption keeps the written form, the voice reads these.
# Acronyms are spelled out letter by letter, a few are said as words, and the desk's own shorthand
# (Sev 2, L3) is said in full, so every line sounds like plain professional English.
LEXICON = [
    (r"\bATT&CK\b", "attack"),
    (r"\bDB-IP\b", "D B I P"),
    (r"\bDShield\b", "D Shield"),
    (r"\bPAN-OS\b", "Pan O S"),
    (r"\bCISA\b", "Sissa"),
    (r"\bCSIRTs?\b", "cyber response team"),
    (r"\bMITRE\b", "Mitre"),
    (r"\bSev ([1-4])\b", r"Severity \1"),
    (r"\bL([1-3])\b", r"Level \1"),
    (r"\bTC-(\d{8})-(\d{3})\b", r"case \2"),
    (r"\bCVE-(\d{4})-(\d+)\b", r"C V E \1, \2"),
    (r"\bOCSF\b", "O C S F"),
    (r"\bSOC\b", "sock"),
    (r"\bKEV\b", "K E V"),
    (r"\b(CVE|SSH|SLA|ISP|IP|DNS|RDP|VPN|URL|API|AI|ML|UTC|SAST|ID|IR|PB)(s?)\b", _letters),
    (r"\bblocklist\.de\b", "blocklist dot D E"),
    (r"\bSANS ISC\b", "Sans I S C"),
]


def spoken(text: str) -> str:
    """The line as the voice should read it."""
    for pat, rep in LEXICON:
        text = re.sub(pat, rep, text)
    return text


def out_of_voice_time() -> bool:
    """True once this refresh's time for new clips is spent (THREATCITY_VOICE_DEADLINE, epoch
    seconds). Lines past it stay quiet with their caption and are voiced on the next refresh."""
    deadline = float(os.environ.get("THREATCITY_VOICE_DEADLINE") or 0)
    return bool(deadline) and time.time() > deadline


CREDITS = {
    "azure": "Narration voices: Azure AI Speech, South African English voices (Leah and Luke), pre-rendered.",
    "kokoro": "Narration voices: Kokoro 82M (Apache 2.0), English, pre-rendered.",
    "edge": "Narration voices: Microsoft Edge read-aloud, South African English voices (Leah and Luke), through edge-tts, pre-rendered.",
    "mixed": "Narration voices: South African English voices (Leah and Luke) where available; Kokoro 82M (Apache 2.0) for the rest.",
    "eleven": "Narration voices: ElevenLabs, pre-rendered.",
}

Line = dict  # {"text": str, "voice": agent id}
Synth = Callable[[str, str], tuple[object, int] | bytes]
Writer = Callable[[Path, object, int], None]


def normalise(raw: list) -> list[Line]:
    """Older lines files were a flat list of strings, or used the old two voice names."""
    out = []
    for x in raw:
        x = {"text": x, "voice": "anchor"} if isinstance(x, str) else dict(x)
        v = ALIAS.get(x["voice"], x["voice"])
        x["voice"] = v if v in KOKORO else "anchor"
        out.append(x)
    return out


SA_ENGINES = ("azure", "edge")


def engine() -> str:
    if os.environ.get("AZURE_SPEECH_KEY"):
        return "azure"
    return "kokoro" if os.environ.get("THREATCITY_VOICE") == "kokoro" else "edge"


def edge_prosody(voice: str) -> tuple[str, str, str]:
    """(voice name, pitch in Hz, rate) for edge-tts. The roster's pitch is a percentage; Leah sits
    near 210 Hz and Luke near 120 Hz, so the same step sounds alike on both. Every agent is at +0% now (no shifts); pace moves a little
    with pitch so two agents on one voice differ in more than tone."""
    name, pitch = AZURE[voice]
    pct = int(pitch.rstrip("%"))
    hz = round(pct * (2.1 if ("Leah" in name or "Thando" in name) else 1.2))
    rate = -4 + round(pct / 2)
    return name, f"{hz:+d}Hz", f"{rate:+d}%"


def voice_id(eng: str, voice: str) -> str:
    if eng == "eleven":
        return f"{ELEVEN[voice]}@{ELEVEN_MODEL}"
    if eng == "azure":
        name, pitch = AZURE[voice]
        return f"{name}@{pitch}"
    if eng == "edge":
        name, hz, rate = edge_prosody(voice)
        return f"{name}@{hz}@{rate}"
    return KOKORO[voice][0]


def clip_name(text: str, voice: str = "anchor", eng: str = "kokoro") -> str:
    return hashlib.sha1(f"{eng}|{voice_id(eng, voice)}|{SPEED}|{text}".encode()).hexdigest()[:16] + ".mp3"


def _kokoro(model_dir: Path) -> Synth:
    from kokoro_onnx import Kokoro

    k = Kokoro(str(model_dir / "kokoro-v1.0.onnx"), str(model_dir / "voices-v1.0.bin"))

    def synth(text: str, voice: str) -> tuple[object, int]:
        text = spoken(text)
        name, lang = KOKORO[voice]
        samples, rate = k.create(text, voice=name, speed=SPEED, lang=lang)
        return samples, rate

    return synth


def _eleven() -> Synth:
    import urllib.request

    key = os.environ["ELEVENLABS_API_KEY"]

    def synth(text: str, voice: str) -> bytes:
        body = json.dumps(
            {
                "text": spoken(text),
                "model_id": ELEVEN_MODEL,
                "voice_settings": {"stability": 0.5, "similarity_boost": 0.75},
            }
        ).encode()
        req = urllib.request.Request(
            f"https://api.elevenlabs.io/v1/text-to-speech/{ELEVEN[voice]}?output_format=mp3_44100_64",
            data=body,
            headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"},
        )
        with urllib.request.urlopen(req, timeout=60) as r:
            out = r.read()
        if len(out) < 2000:
            raise OSError("ElevenLabs returned no audio")
        return out

    return synth


def _azure() -> Synth:
    import urllib.request
    from xml.sax.saxutils import escape

    key = os.environ["AZURE_SPEECH_KEY"]
    region = os.environ.get("AZURE_SPEECH_REGION") or "southafricanorth"
    url = f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1"

    def synth(text: str, voice: str) -> bytes:
        text = spoken(text)
        name, pitch = AZURE[voice]
        ssml = (
            "<speak version='1.0' xml:lang='en-ZA'>"
            f"<voice name='{name}'><prosody rate='-4%' pitch='{pitch}'>{escape(text)}</prosody></voice></speak>"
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


def _edge() -> Synth:
    import asyncio

    import edge_tts

    async def go(text: str, name: str, hz: str, rate: str) -> bytes:
        out = bytearray()
        async for chunk in edge_tts.Communicate(text, name, rate=rate, pitch=hz).stream():
            if chunk["type"] == "audio":
                out += chunk["data"]
        if len(out) < 2000:
            raise OSError("edge-tts returned no audio")
        return bytes(out)

    def synth(text: str, voice: str) -> bytes:
        text = spoken(text)
        name, hz, rate = edge_prosody(voice)
        try:
            return asyncio.run(go(text, name, hz, rate))
        except Exception as exc:  # noqa: BLE001 - an isiZulu voice that cannot read a line hands it on
            if name not in ZU_STANDIN:
                raise
            print(f"Voice: {name} could not read a line ({type(exc).__name__}); {ZU_STANDIN[name]} read it")
            return asyncio.run(go(text, ZU_STANDIN[name], hz, rate))

    return synth


def _usage(out_dir: Path, month: str, day: str, name: str = "usage.json") -> tuple[int, int]:
    """(characters used this month, characters used today)."""
    try:
        u = json.loads((out_dir / name).read_text())
    except (OSError, ValueError):
        return 0, 0
    if u.get("month") != month:
        return 0, 0
    return int(u.get("chars", 0)), int(u.get("day_chars", 0)) if u.get("day") == day else 0


def allowance(used_month: int, used_today: int, now: datetime, budget: int = AZURE_MONTHLY_BUDGET) -> int:
    """Today's share of what is left of the month's free characters."""
    days = calendar.monthrange(now.year, now.month)[1]
    left_days = days - now.day + 1
    left = max(0, budget - used_month + used_today)
    return max(0, left // left_days - used_today)


def _write_mp3(path: Path, samples: object, rate: int) -> None:
    import soundfile as sf

    try:
        sf.write(path, samples, rate, format="MP3", bitrate_mode="VARIABLE", compression_level=0.75)
    except TypeError:
        sf.write(path, samples, rate, format="MP3")


def _has(p: Path) -> bool:
    return p.is_file() and p.stat().st_size > 0


EDGE_WORKERS = 8


def _edge_parallel(lines: list[Line], out_dir: Path, synth: Synth) -> None:
    """Voice the missing lines several at a time (the remote voice is network bound), lead of the
    queue first, until the time limit. What is left keeps its caption until a later refresh."""
    from concurrent.futures import ThreadPoolExecutor

    todo = [x for x in lines if not _has(out_dir / clip_name(x["text"], x["voice"], "edge"))]

    def one(x: Line) -> None:
        if out_of_voice_time():
            return
        target = out_dir / clip_name(x["text"], x["voice"], "edge")
        try:
            target.write_bytes(synth(x["text"], x["voice"]))  # type: ignore[arg-type]
        except Exception as exc:  # noqa: BLE001 - the main loop retries it or hands it to Kokoro
            print(f"Voice: a line failed in parallel ({type(exc).__name__})")

    with ThreadPoolExecutor(max_workers=EDGE_WORKERS) as pool:
        list(pool.map(one, todo))


def render(
    lines: list[Line],
    out_dir: Path,
    synth: Synth | None = None,
    write: Writer | None = None,
    model_dir: Path | None = None,
    eng: str | None = None,
    month: str | None = None,
    now: datetime | None = None,
    azure_synth: Synth | None = None,
    eleven_synth: Synth | None = None,
) -> dict:
    """Lines come in playing order, so the lead of the queue gets the South African voices first."""
    eng = eng or engine()
    now = now or datetime.now(UTC)
    month = month or now.strftime("%Y-%m")
    day = now.strftime("%Y-%m-%d")
    out_dir.mkdir(parents=True, exist_ok=True)
    used, today = _usage(out_dir, month, day)
    room = allowance(used, today, now) if eng == "azure" else (10**9 if eng == "edge" else 0)
    el_on = bool(ELEVEN) and (eleven_synth is not None or bool(os.environ.get("ELEVENLABS_API_KEY")))
    el_used, el_today = _usage(out_dir, month, day, "eleven_usage.json")
    el_room = allowance(el_used, el_today, now, ELEVEN_MONTHLY_BUDGET) if el_on else 0
    el = eleven_synth
    clips: dict[str, dict[str, str]] = {}
    made, late, engines = 0, 0, set()
    kokoro_synth = synth if (eng == "kokoro" or azure_synth is not None) else None
    az = azure_synth or (synth if eng in SA_ENGINES else None)
    if eng == "edge" and synth is None:
        _edge_parallel(lines, out_dir, az or _edge())
    for line in lines:
        text, voice = line["text"], line["voice"]
        if voice in ELEVEN:
            etarget = out_dir / clip_name(text, voice, "eleven")
            if el_on and not _has(etarget) and len(text) <= el_room and not out_of_voice_time():
                try:
                    el = el or _eleven()
                    etarget.write_bytes(el(text, voice))  # type: ignore[arg-type]
                    el_room -= len(text)
                    el_used += len(text)
                    el_today += len(text)
                    made += 1
                except Exception as exc:  # noqa: BLE001 - any ElevenLabs failure hands the line on
                    print(f"Voice: eleven failed ({type(exc).__name__}); the other voices read this line")
                    el_room = 0
            if _has(etarget):
                engines.add("eleven")
                clips.setdefault(voice, {})[text] = etarget.name
                continue
        use = "kokoro"
        if eng in SA_ENGINES:
            if _has(out_dir / clip_name(text, voice, eng)) or len(text) <= room:
                use = eng
        name = clip_name(text, voice, use)
        target = out_dir / name
        if not _has(target) and use == "edge" and out_of_voice_time():
            late += 1
            continue
        if not _has(target):
            if use in SA_ENGINES:
                az = az or (_azure() if use == "azure" else _edge())
                try:
                    target.write_bytes(az(text, voice))  # type: ignore[arg-type]
                    room -= len(text)
                    used += len(text)
                    today += len(text)
                except Exception as exc:  # noqa: BLE001 - any failure of the remote voice falls back
                    print(f"Voice: {use} failed ({type(exc).__name__}); Kokoro for the rest")
                    room, use = 0, "kokoro"
                    name = clip_name(text, voice, use)
                    target = out_dir / name
            if use == "kokoro" and not _has(target):
                if kokoro_synth is None:
                    assert model_dir is not None, "model_dir is needed to load the voice"
                    kokoro_synth = _kokoro(model_dir)
                out = kokoro_synth(text, voice)
                if isinstance(out, bytes):
                    target.write_bytes(out)
                else:
                    samples, rate = out
                    (write or _write_mp3)(target, samples, rate)
            made += 1
        engines.add(use)
        clips.setdefault(voice, {})[text] = name
    keep = {n for v in clips.values() for n in v.values()}
    removed = 0
    for old in out_dir.glob("*.mp3"):
        if old.name not in keep:
            old.unlink()
            removed += 1
    used_eng = "mixed" if len(engines) > 1 else (engines.pop() if engines else eng)
    manifest = {
        "engine": used_eng,
        "accent": "en-za" if used_eng in SA_ENGINES else "en-gb" if used_eng == "kokoro" else "mixed",
        "voices": {
            v: voice_id(used_eng if used_eng in ("azure", "edge", "kokoro") else eng, v) for v in KOKORO
        },
        "credit": CREDITS[used_eng],
        "clips": clips,
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")))
    if eng == "azure":
        (out_dir / "usage.json").write_text(
            json.dumps({"month": month, "chars": used, "day": day, "day_chars": today})
        )
    if el_on:
        (out_dir / "eleven_usage.json").write_text(
            json.dumps({"month": month, "chars": el_used, "day": day, "day_chars": el_today})
        )
    print(
        f"Voice [{used_eng}]: {len(lines)} lines, {made} rendered, {removed} removed, {late} left for the next refresh"
    )
    return manifest


def missing(lines: list[Line], out_dir: Path, eng: str | None = None, eleven_room: int = 0) -> list[Line]:
    """Lines that have no rendered clip yet, in any engine.

    With eleven_room (characters ElevenLabs may still voice today), a line that has an agent voice
    but only an older clip from another engine also counts, so it is upgraded while there is room.
    """
    eng = eng or engine()
    if eleven_room > 0:
        room = eleven_room
        out: list[Line] = []
        for x in lines:
            if x["voice"] in ELEVEN and not _has(out_dir / clip_name(x["text"], x["voice"], "eleven")):
                if len(x["text"]) <= room:
                    room -= len(x["text"])
                    out.append(x)
                    continue
            if missing([x], out_dir, eng):
                out.append(x)
        return out
    # Edge has no budget, so a line voiced earlier by Kokoro is redone in the South African voice.
    engs = ("edge",) if eng == "edge" else ("azure", "kokoro") if eng == "azure" else ("kokoro",)
    return [
        x
        for x in lines
        if not any(
            _has(out_dir / clip_name(x["text"], x["voice"], e))
            for e in (engs + ("eleven",) if x["voice"] in ELEVEN else engs)
        )
    ]


def _eleven_room(out_dir: Path) -> int:
    """Characters ElevenLabs may still voice today; zero without the key or a voice list."""
    if not ELEVEN or not os.environ.get("ELEVENLABS_API_KEY"):
        return 0
    now = datetime.now(UTC)
    used, today = _usage(out_dir, now.strftime("%Y-%m"), now.strftime("%Y-%m-%d"), "eleven_usage.json")
    return allowance(used, today, now, ELEVEN_MONTHLY_BUDGET)


def main() -> None:
    if sys.argv[1] == "--check":
        # Cheap pass for every refresh: if every line already has a clip, refresh the manifest
        # without loading the model, and tell the workflow it can skip the voice install.
        lines_path, out_dir = Path(sys.argv[2]), Path(sys.argv[3])
        lines = normalise(json.loads(lines_path.read_text()))
        todo = missing(lines, out_dir, eleven_room=_eleven_room(out_dir))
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
