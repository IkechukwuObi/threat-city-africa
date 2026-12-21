"""Lerato: recent cyber security news and advisories from public RSS and Atom feeds.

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

from ..http import get, why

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
    ("Daily Maverick", "https://www.dailymaverick.co.za/dmrss/", "local", True, 72),
    ("Moneyweb", "https://www.moneyweb.co.za/feed/", "local", True, 72),
    ("TimesLIVE", "https://www.timeslive.co.za/arc/outboundfeeds/rss/category/news/", "local", True, 72),
    (
        "News24",
        # Routes tried in order. The old feeds host stopped answering on 15 Dec 2026 ("connection
        # failed" on every refresh), so the newer feeds host and a Google News search limited to
        # news24.com stand behind it. The status records which route answered.
        (
            "https://feeds.news24.com/articles/news24/TopStories/rss",
            "https://feeds.capi24.com/v1/Search/articles/news24/TopStories/rss",
            "https://news.google.com/rss/search?q=site:news24.com+(cyber+OR+hack+OR+breach+OR+ransomware"
            "+OR+fraud)&hl=en-ZA&gl=ZA&ceid=ZA:en",
        ),
        "local",
        True,
        72,
    ),
    ("CISA advisories", "https://www.cisa.gov/cybersecurity-advisories/all.xml", "world", False, 72),
    ("BleepingComputer", "https://www.bleepingcomputer.com/feed/", "world", False, 72),
    ("The Hacker News", "https://feeds.feedburner.com/TheHackersNews", "world", False, 72),
    ("The Record", "https://therecord.media/feed", "world", False, 72),
    ("SecurityWeek", "https://www.securityweek.com/feed/", "world", False, 72),
    ("BBC News", "https://feeds.bbci.co.uk/news/technology/rss.xml", "world", True, 72),
    # Breach trackers: every item is an incident, so no topic filter.
    ("DataBreaches.net", "https://databreaches.net/feed/", "world", False, 72),
    (
        "Have I Been Pwned",
        "https://feeds.feedburner.com/HaveIBeenPwnedLatestBreaches",
        "world",
        False,
        24 * 14,
    ),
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


SANREN_URL = "https://csirt.sanren.ac.za/announcements/advisories/"
SANREN_BASE = "https://csirt.sanren.ac.za"
SANREN_KEEP_HOURS = 24 * 45
_MONTHS = {m: i for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec".split(), 1)}


def parse_sanren(html: str, now: datetime) -> list[dict]:
    """Advisories from SANReN CSIRT, South Africa's academic CSIRT, from its public advisories page,
    which has no RSS feed. Each entry is a heading, a Read More link to /announcements/advisory-.../
    and an author and date line ("Jan. 8, 2026, 10:31 a.m.")."""
    out = []
    for m in re.finditer(r'href="((?:https://csirt\.sanren\.ac\.za)?/announcements/advisory-[^"]+)"', html):
        link = m.group(1)
        if link.startswith("/"):
            link = SANREN_BASE + link
        link = _safe_link(link)
        if not link or any(x["url"] == link for x in out):
            continue
        before = html[max(0, m.start() - 1500) : m.start()]
        heads = re.findall(r"<h[1-6][^>]*>(.*?)</h[1-6]>", before, re.S)
        title = _text(heads[-1]) if heads else ""
        after = html[m.end() : m.end() + 600]
        d = re.search(r"\b([A-Z][a-z]{2,8})\.? (\d{1,2}), (\d{4})", after)
        published = None
        if d and d.group(1)[:3].lower() in _MONTHS:
            published = datetime(
                int(d.group(3)), _MONTHS[d.group(1)[:3].lower()], int(d.group(2)), 12, tzinfo=UTC
            )
        if not title or not published:
            continue
        if now - published > timedelta(hours=SANREN_KEEP_HOURS) or published - now > timedelta(days=1):
            continue
        out.append(
            {
                "id": "news-" + hashlib.sha1(link.encode()).hexdigest()[:10],
                "title": title,
                "summary": "Security advisory from SANReN CSIRT, the South African academic CSIRT.",
                "outlet": "SANReN CSIRT",
                "url": link,
                "published": published.isoformat(),
                "sa_confidence": "certain",
                "sa": True,
                "official": True,
                "topic": topic(title),
            }
        )
    return out


def _robots_allow(url: str) -> bool:
    """Read the site's robots.txt first and stay away if it asks us to."""
    from urllib.robotparser import RobotFileParser

    try:
        rp = RobotFileParser()
        rp.parse(get(SANREN_BASE + "/robots.txt", retries=0).text.splitlines())
        return rp.can_fetch("threat-city-pipeline", url)
    except Exception:  # noqa: BLE001 - no robots file means no rule against us
        return True


def fetch(now: datetime | None = None) -> dict:
    now = now or datetime.now(UTC)
    items: list[dict] = []
    status = []
    for outlet, url, origin, filtered, keep in FEEDS:
        routes = url if isinstance(url, tuple) else (url,)
        errors = []
        for n, route in enumerate(routes):
            try:
                got = parse(get(route, retries=1).content, outlet, origin, filtered, now, keep)
            except Exception as exc:  # noqa: BLE001 - any feed failure is skipped
                errors.append(why(exc))
                continue
            if "news.google.com" in route:
                for g in got:
                    g["title"] = re.sub(rf"\s+-\s+{re.escape(outlet)}$", "", g["title"])
                    g["via"] = "Google News"
            items += got
            entry = {"outlet": outlet, "ok": True, "items": len(got)}
            if n:
                entry["route"] = f"fallback {n}" + (", Google News" if "news.google.com" in route else "")
                entry["primary_error"] = errors[0]
            status.append(entry)
            break
        else:
            status.append({"outlet": outlet, "ok": False, "error": "; ".join(dict.fromkeys(errors))})
    # SANReN CSIRT publishes advisories on a web page with no feed: read it politely, once a refresh.
    try:
        if _robots_allow(SANREN_URL):
            got = parse_sanren(get(SANREN_URL, retries=1).text, now)
            items += got
            status.append({"outlet": "SANReN CSIRT", "ok": True, "items": len(got)})
        else:
            status.append({"outlet": "SANReN CSIRT", "ok": False, "error": "robots.txt asks us not to"})
    except Exception as exc:  # noqa: BLE001 - a failed page is skipped
        status.append({"outlet": "SANReN CSIRT", "ok": False, "error": why(exc)})
    # The ticker carries a ranked few; the breach finder reads every story that came in.
    return {"fetched_at": now.isoformat(), "items": rank(items, now), "feeds": status, "pool": items}
