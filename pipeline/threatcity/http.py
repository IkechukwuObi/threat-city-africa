"""Small HTTP helper with a polite user agent and retries."""

from __future__ import annotations

import re
import time

import requests

from .config import HTTP_TIMEOUT, USER_AGENT


def get(url: str, *, retries: int = 3, stream: bool = False) -> requests.Response:
    last: Exception | None = None
    for attempt in range(retries):
        try:
            resp = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=HTTP_TIMEOUT, stream=stream)
            resp.raise_for_status()
            return resp
        except requests.RequestException as exc:  # pragma: no cover - network path
            last = exc
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"GET failed for {url}: {last}")


def why(exc: BaseException) -> str:
    """A short, plain reason a fetch failed, for the health record (HTTP status, timeout, and so on)."""
    text = str(exc)
    m = re.search(r"\b([45]\d\d) (?:Client|Server) Error", text)
    if m:
        return f"HTTP {m.group(1)}"
    for needle, label in (
        ("Timeout", "timed out"),
        ("timed out", "timed out"),
        ("SSL", "TLS error"),
        ("Name or service", "DNS failure"),
        ("Connection", "connection failed"),
        ("robots", "robots.txt"),
    ):
        if needle.lower() in text.lower():
            return label
    return type(exc).__name__
