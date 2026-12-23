"""Pronunciation check (Ike, 23 Dec: "I taught you how to say these names and you're still saying them wrong").

A line with no recorded clip is read in the browser from its plain respelling, with no IPA. So each
respelling for a name Ike taught must, read as plain English, sound the same as its IPA. This reads
the lexicon from web/lib/voices.ts, phonemizes every respelling with Kokoro's own tokenizer, and fails
when the sound differs from the IPA.

Usage: python -I scripts/check_pronunciation.py REPO_ROOT
"""
import re, sys
from pathlib import Path
from kokoro_onnx.tokenizer import Tokenizer

CHECKED = {"Thandi", "Themba", "Palesa", "Lerato", "Sipho", "Kagiso", "Bongani", "Mandla", "Tumelo", "Zanele", "Johan", "AI", "CISA"}

def norm(p: str) -> str:
    p = re.sub(r"[ˈˌː\s\-.,]", "", p)
    for a, b in [("oʊ", "o"), ("ʊə", "o"), ("eɪ", "e"), ("aɪ", "ai"), ("ɛ", "e"), ("ɔ", "o"), ("ɑ", "a"), ("ɐ", "a"), ("ɪ", "i"), ("ɹ", "r"), ("ɚ", "er"), ("ŋɡ", "ng"), ("ŋ", "n"), ("ɡ", "g"), ("ʊ", "u"), ("ə", "a")]:
        p = p.replace(a, b)
    return p

def main(root: str) -> int:
    src = Path(root, "web/lib/voices.ts").read_text()
    lex = re.findall(r'\{ word: "([^"]+)", say: "([^"]+)", ipa: "([^"]+)" \}', src)
    tok = Tokenizer()
    bad = 0
    for word, say, ipa in lex:
        if word not in CHECKED:
            continue
        heard = tok.phonemize(say, "en-us")
        ok = norm(heard) == norm(ipa)
        print(f"{'ok ' if ok else 'BAD'} {word:8} say={say:18} heard={heard:18} ipa={ipa}")
        bad += not ok
    missing = CHECKED - {w for w, _, _ in lex}
    for w in sorted(missing):
        print(f"BAD {w}: no respelling in the lexicon"); bad += 1
    return 1 if bad else 0

if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else "."))
