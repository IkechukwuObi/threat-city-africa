"""Fail if the built site holds a secret key. The site may carry the Supabase publishable key (made for
browsers, read only through row level security), never a secret or service role key.

python3 scripts/check_bundle_secrets.py web/out
"""

import base64
import json
import re
import sys
from pathlib import Path

SECRET = re.compile(r"sb_secret_[A-Za-z0-9_-]{10,}")
JWT = re.compile(r"eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}")


def role(payload: str) -> str | None:
    try:
        pad = payload + "=" * (-len(payload) % 4)
        return json.loads(base64.urlsafe_b64decode(pad)).get("role")
    except (ValueError, json.JSONDecodeError):
        return None


def main() -> None:
    root = Path(sys.argv[1] if len(sys.argv) > 1 else "web/out")
    bad = []
    for p in root.rglob("*"):
        if not p.is_file() or p.suffix not in {".js", ".html", ".json", ".txt", ".map"}:
            continue
        text = p.read_text(errors="ignore")
        if SECRET.search(text):
            bad.append(f"{p}: a Supabase secret key")
        for m in JWT.finditer(text):
            if role(m.group(1)) not in (None, "anon"):
                bad.append(f"{p}: a JWT with role {role(m.group(1))}")
    if bad:
        print("Secret keys in the site bundle:\n" + "\n".join(bad))
        sys.exit(1)
    print(f"No secret keys in {root}")


if __name__ == "__main__":
    main()
