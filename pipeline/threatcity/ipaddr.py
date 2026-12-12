"""IPv4 helpers. DShield pads octets with zeros (045.148.010.240), so normalise first."""

from __future__ import annotations


def normalise_ipv4(raw: str) -> str | None:
    parts = str(raw).strip().split(".")
    if len(parts) != 4:
        return None
    try:
        octets = [int(p) for p in parts]
    except ValueError:
        return None
    if any(o < 0 or o > 255 for o in octets):
        return None
    return ".".join(str(o) for o in octets)


def ipv4_to_int(ip: str) -> int:
    a, b, c, d = (int(p) for p in ip.split("."))
    return (a << 24) | (b << 16) | (c << 8) | d


def int_to_ipv4(n: int) -> str:
    return ".".join(str((n >> s) & 255) for s in (24, 16, 8, 0))
