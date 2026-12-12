"""The Lookout: recent cyber security news and advisories from public RSS and Atom feeds.

Mainstream outlets are included too, so business and industry cyber news (a bank investing in
defences, a new regulation) sits beside the threats. Organisations are named only as the outlet
names them, and the site always links the report; nothing is ever named from IP or network data.

South African outlets come first; their general news feeds are filtered to security stories.
International outlets and advisories follow, and any of their stories that mention South Africa
are moved up with the local ones. Only the headline, a short plain text summary, the outlet, the
time and the link are kept, and the site always links back to the original report.

A feed that does not answer is skipped, so one outage never stops a refresh.
"""

from __future__ import annotations

import hashlib
import html
import re
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from xml.etree import ElementTree as ET

from ..http import get

# (outlet, url, origin, filter to security stories, hours to keep)
# origin: "official" is a South African public body, "local" a South African outlet, "world" the rest.
# Official bodies publish rarely, so their notices stay on the desk for longer.
FEEDS = [
    ("Information Regulator", "https://inforegulator.org.za/feed/", "official", False, 24 * 45),
    ("SABRIC", "https://www.sabric.co.za/feed/", "official", True, 24 * 45),
    ("SA Government", "https://www.gov.za/news-feed", "official", True, 24 * 7),
    ("MyBroadband", "https://mybroadband.co.za/news/feed", "local", True, 72),
    ("TechCentral", "https://techcentral.co.za/feed/", "local", True, 72),
    ("ITWeb", "https://www.itweb.co.za/rss", "local", True, 72),
    ("BusinessTech", "https://businesstech.co.za/news/feed/", "local", True, 72),
    ("News24", "https://feeds.news24.com/articles/news24/TopStories/rss", "local", True, 72),
    ("CISA advisories", "https://www.cisa.gov/cybersecurity-advisories/all.xml", "world", False, 72),
    ("BleepingComputer", "https://www.bleepingcomputer.com/feed/", "world", False, 72),
    ("The Hacker News", "https://feeds.feedburner.com/TheHackersNews", "world", False, 72),
    ("The Record", "https://therecord.media/feed", "world", False, 72),
    ("SecurityWeek", "https://www.securityweek.com/feed/", "world", False, 72),
    ("BBC News", "https://feeds.bbci.co.uk/news/technology/rss.xml", "world", True, 72),
]

SECURITY = re.compile(
    r"\b(cyber\w*|hack\w*|ransomware|malware|breach\w*|data leak\w*|leak\w*|phishing|scam\w*|fraud\w*|"
    r"vulnerab\w*|exploit\w*|zero[- ]day|ddos|spyware|infostealer\w*|botnet\w*|popia|information regulator|"
    r"csirt|cert|patch\w*|compromis\w*|stolen data|identity theft|sim swap\w*|extortion|hijack\w*|"
    r"remote access|rat attacks?|banking app|one time pin|otp|privacy|paia|enforcement notice)\b",
    re.I,
)
SA = re.compile(
    r"\b(south afric\w*|mzansi|johannesburg|joburg|cape town|durban|pretoria|tshwane|gauteng|"
    r"western cape|kwazulu|sars|sassa|eskom|transnet|telkom|vodacom|mtn|cell c|capitec|absa|fnb|"
    r"standard bank|nedbank|discovery bank|discovery health|popia|information regulator|sabric|sarb|"
    r"south african reserve bank|home affairs|ekurhuleni|nelson mandela bay)\b",
    re.I,
)
KEEP_HOURS = 72
MAX_ITEMS = 14
SUMMARY_CHARS = 280

TOPICS = [
    ("Ransomware", r"ransomware|extortion"),
    ("Data breach", r"breach|leak|stolen data|exposed"),
    ("Scam and fraud", r"scam|fraud|phishing|sim swap|identity theft"),
    ("Vulnerability", r"vulnerab|exploit|zero[- ]day|patch|cve-"),
    ("Malware", r"malware|spyware|infostealer|botnet|trojan"),
    ("Outage and attack", r"ddos|outage|disrupt"),
    ("Policy and regulation", r"popia|regulator|\blaw\b|\bbill\b|policy|\bfined?\b"),
    ("Industry and investment", r"invest|fund|acqui|partner|launch|hire|spend"),
]


def _text(x: str | None) -> str:
    """Plain text from an RSS field: tags, entities and extra spaces removed."""
    t = re.sub(r"<[^>]+>", " ", x or "")
    t = html.unescape(t)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def _when(raw: str | None) -> datetime | None:
    if not raw:
        return None
    raw = raw.strip()
    try:
        d = parsedate_to_datetime(raw)
    except (TypeError, ValueError):
        try:
            d = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            return None
    return d if d.tzinfo else d.replace(tzinfo=UTC)


def _safe_link(url: str) -> str | None:
    url = (url or "").strip()
    return url if re.match(r"^https://[^\s\"'<>]+$", url) else None


def topic(text: str) -> str:
    for name, pat in TOPICS:
        if re.search(pat, text, re.I):
            return name
    return "Security news"


def sa_confidence(origin: str, blob: str) -> str:
    """How sure we are that a story is about South Africa.

    certain: published by a South African public body (the Regulator, SABRIC, government).
    high: the report itself names South Africa, a South African place or a South African body.
    low: a South African outlet, but the report does not name South Africa.
    none: an international outlet that does not name South Africa.
    """
    if origin == "official":
        return "certain"
    if SA.search(blob):
        return "high"
    return "low" if origin == "local" else "none"


def parse(
    xml: bytes | str, outlet: str, origin: str, filtered: bool, now: datetime, keep_hours: int = KEEP_HOURS
) -> list[dict]:
    """Items from one RSS or Atom document."""
    root = ET.fromstring(xml)
    atom = "{http://www.w3.org/2005/Atom}"
    nodes = root.findall(".//item") or root.findall(f".//{atom}entry")
    out = []
    for n in nodes:

        def f(tag: str, n: ET.Element = n) -> str | None:
            el = n.find(tag)
            if el is None:
                el = n.find(f"{atom}{tag}")
            return el.text if el is not None else None

        title = _text(f("title"))
        link = f("link")
        if not link:
            el = n.find(f"{atom}link")
            link = el.get("href") if el is not None else None
        link = _safe_link(link or "")
        summary = _text(f("description") or f("summary") or f("content"))
        published = _when(
            f("pubDate") or f("published") or f("updated") or f("{http://purl.org/dc/elements/1.1/}date")
        )
        if not title or not link or not published:
            continue
        if now - published > timedelta(hours=keep_hours) or published - now > timedelta(hours=2):
            continue
        blob = f"{title} {summary}"
        if filtered and not SECURITY.search(blob):
            continue
        if len(summary) > SUMMARY_CHARS:
            summary = summary[:SUMMARY_CHARS].rsplit(" ", 1)[0] + "..."
        out.append(
            {
                "id": "news-" + hashlib.sha1(link.encode()).hexdigest()[:10],
                "title": title,
                "summary": summary,
                "outlet": outlet,
                "url": link,
                "published": published.astimezone(UTC).isoformat(),
                "sa_confidence": (conf := sa_confidence(origin, blob)),
                "sa": conf in ("certain", "high"),
                "official": origin == "official",
                "topic": topic(blob),
            }
        )
    return out


def rank(items: list[dict], now: datetime) -> list[dict]:
    """South Africa first, then the freshest; one story per headline."""
    seen: set[str] = set()
    uniq = []
    for it in sorted(items, key=lambda x: x["published"], reverse=True):
        key = re.sub(r"\W+", " ", it["title"].lower()).strip()
        if key in seen:
            continue
        seen.add(key)
        uniq.append(it)
    za = [x for x in uniq if x["sa"]]
    world = [x for x in uniq if not x["sa"]]
    # At least half local when there is enough, then fill with the world.
    picked = za[: max(MAX_ITEMS // 2, MAX_ITEMS - len(world))] + world
    return picked[:MAX_ITEMS]


def fetch(now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    items: list[dict] = []
    status = []
    for outlet, url, origin, filtered, keep in FEEDS:
        try:
            got = parse(get(url, retries=1).content, outlet, origin, filtered, now, keep)
            items += got
            status.append({"outlet": outlet, "ok": True, "items": len(got)})
        except Exception as exc:  # noqa: BLE001 - any feed failure is skipped
            status.append({"outlet": outlet, "ok": False, "error": type(exc).__name__})
    return {"fetched_at": now.isoformat(), "items": rank(items, now), "feeds": status}
