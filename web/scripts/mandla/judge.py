# Mandla's voice gate (Ike, 29 Dec: every clip passes a recorded audio + Whisper check before any voice report or push).
"""Mandla's verdict on gate output: names per Ike's list, 'A I' as letters, gaps, early ends."""
import json, re, sys
OK = {  # what Whisper writes when the name is said right
 "Thandi": r"\bt(h)?and(i|y|ie|ee)\b", "Themba": r"\bt(h)?emba\b", "Lerato": r"\ble ?rato\b", "Sipho": r"\bsee?p(h)?o\b",
 "Kagiso": r"\bka(ch|h|kh)(i|ee|e)s(o|a)\b", "Johan": r"\bjo(h)?an+\b", "Zanele": r"\bzan(e|i)le\b", "Mandla": r"\bmandla\b",
 "Bongani": r"\bbongani\b", "Palesa": r"\b(p|b)al+esa\b", "Tumelo": r"\btumelo\b"}
BAD = {"Thandi": r"\bt(h)?ond(i|y)\b|\btundi|\btundee", "Kagiso": r"\bkag(u)?is(o|a)\b|\bkaguisa", "Mandla": r"\bmonla\b|\bmondla\b"}
SAY = {"Tahn-dee":"Thandi","Tem-bah":"Themba","Leh-rah-toh":"Lerato","See-po":"Sipho","Ka-chee-so":"Kagiso","Jo-hahn":"Johan","Zah-neh-leh":"Zanele","Mahnd-lah":"Mandla","Bawn-gah-nee":"Bongani","Bah-leh-sah":"Palesa","Too-meh-loh":"Tumelo"}
def judge(text, said, dur, gap):
    t = text.lower(); probs = []
    for sp, name in SAY.items():
        if sp in said:
            if re.search(BAD.get(name, r"$^"), t): probs.append(f"{name} mispronounced")
            elif not re.search(OK[name], t): probs.append(f"{name} unclear")
    if "Eh-eye" in said and not re.search(r"\ba\.? ?i\b|\bai\b", t): probs.append("A I not as letters")
    if gap > 1.2: probs.append(f"{gap:.1f}s gap")
    words = len(re.findall(r"[A-Za-z0-9']+", said)); heard = len(re.findall(r"[A-Za-z0-9']+", text))
    if words >= 4 and heard < 0.6 * words: probs.append("ends early or garbled")
    return probs
if __name__ == "__main__":
    keys = dict(l.split("|",1) for l in open(sys.argv[1]).read().splitlines() if "|" in l)
    rows = {}
    for p in sys.argv[2:]:
        for l in open(p):
            d = json.loads(l); rows[d["file"].removesuffix(".mp3")] = d
    bad = 0
    for f, key in keys.items():
        d = rows.get(f)
        if not d: print("MISSING", f, key[:60]); bad += 1; continue
        said = key.split("|", 2)[2]
        p = judge(d["text"], said, d["dur"], d["gap"])
        if p: bad += 1; print("OFF", f, "; ".join(p), "|", said[:70], "=>", d["text"][:90])
    print(f"{len(keys)-bad} of {len(keys)} pass")
