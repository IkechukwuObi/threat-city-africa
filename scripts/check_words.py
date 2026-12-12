"""Fail the build if a banned word or a forbidden brand appears anywhere in the repo.

The words are assembled from parts so this file never contains them itself.
Rule 1: one word is never used anywhere in this production (the one for a trial run of a product).
Rule 2: nothing from a previous employer's product may appear (code, assets or name).
"""

from __future__ import annotations

import re
import subprocess
import sys

BANNED = {
    "the word for a trial run": re.compile(r"\b" + "d" + "emo" + r"s?\b", re.IGNORECASE),
    "a previous employer's product name": re.compile(r"\b" + "go" + "le" + r"\b", re.IGNORECASE),
}
SKIP_SUFFIXES = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".woff", ".woff2", ".glb", ".parquet")


def tracked_files() -> list[str]:
    out = subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], capture_output=True, text=True, check=True)
    return [f for f in out.stdout.splitlines() if f and not f.endswith(SKIP_SUFFIXES)]


def main() -> int:
    problems = []
    for path in tracked_files():
        if "/" + "node_modules/" in "/" + path:
            continue
        try:
            text = open(path, encoding="utf-8").read()
        except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
            continue
        for label, pattern in BANNED.items():
            for m in pattern.finditer(text):
                line = text.count("\n", 0, m.start()) + 1
                problems.append(f"{path}:{line}: {label}")
            if pattern.search(path):
                problems.append(f"{path}: file name contains {label}")
    if problems:
        print("Banned words found:\n" + "\n".join(problems))
        return 1
    print("Word check passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
