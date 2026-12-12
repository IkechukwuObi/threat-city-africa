"""Small HTTP helper with a polite user agent and retries."""

from __future__ import annotations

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
