from threatcity.feeds import dshield, kev


def test_dshield_parses_bare_list():
    rows = dshield.parse_sources([{"ip": "001.002.003.004", "attacks": "10", "count": "3"}])
    assert rows == [{"ip": "1.2.3.4", "attacks": 10, "targets": 3, "first_seen": None, "last_seen": None}]


def test_dshield_parses_wrapped_list_and_skips_junk():
    rows = dshield.parse_sources({"sources": [{"ip": "bad"}, {"source": "8.8.8.8", "reports": 5}]})
    assert [r["ip"] for r in rows] == ["8.8.8.8"]
    assert rows[0]["attacks"] == 5


def test_kev_marks_ransomware():
    rows = kev.parse(
        {
            "vulnerabilities": [
                {"cveID": "CVE-1", "knownRansomwareCampaignUse": "Known", "dateAdded": "2026-01-01"},
                {"cveID": "CVE-2", "knownRansomwareCampaignUse": "Unknown", "dateAdded": "2026-01-02"},
            ]
        }
    )
    assert [r["ransomware"] for r in rows] == [True, False]


def test_blocklist_parsing_skips_comments_and_ipv6():
    from threatcity.feeds import blocklists

    text = "# header\n1.2.3.4\n\n2001:db8::1\n005.006.007.008 # note\n"
    assert blocklists.parse_ips(text) == ["1.2.3.4", "5.6.7.8"]


def test_dshield_block_parsing():
    text = (
        "# comment\nStart\tEnd\tNetblock\tAttacks\tName\tCountry\temail\n"
        "045.148.010.000\t045.148.010.255\t24\t9001\tEXAMPLE-AS\tNL\tabuse@example.net\n"
    )
    rows = dshield.parse_block(text)
    assert rows == [
        {
            "network": "45.148.10.0/24",
            "start": "45.148.10.0",
            "attacks": 9001,
            "name": "EXAMPLE-AS",
            "country": "NL",
        }
    ]


def test_sanren_advisories_are_read_from_their_page():
    from datetime import UTC, datetime

    from threatcity.feeds.news import parse_sanren

    html = (
        '<div><h4>n8n Vulnerabilities</h4><a href="/announcements/advisory-08122026/">Read More</a>'
        "<p>Heloise Meyer | Dec. 8, 2026, 10:31 a.m.</p></div>"
        '<div><h4>Old one</h4><a href="/announcements/advisory-09092026/">Read More</a> Sept. 9, 2026</div>'
    )
    got = parse_sanren(html, datetime(2026, 12, 13, tzinfo=UTC))
    assert [x["title"] for x in got] == ["n8n Vulnerabilities"]
    assert got[0]["official"] and got[0]["sa"] and got[0]["url"].startswith("https://csirt.sanren.ac.za/")


def test_news_falls_back_to_the_next_route_and_says_which(monkeypatch):
    from datetime import UTC, datetime

    from threatcity.feeds import news

    now = datetime(2026, 12, 16, 9, 0, tzinfo=UTC)
    rss = (
        b"<rss><channel><item><title>Retailer hit by ransomware attack - News24</title>"
        b"<link>https://news.google.com/rss/articles/abc</link>"
        b"<pubDate>Tue, 16 Dec 2026 08:00:00 GMT</pubDate><description>Breach at a retailer</description>"
        b"</item></channel></rss>"
    )

    class R:
        content = rss
        text = ""

    def fake_get(url, retries=1):
        if "news.google.com" in url:
            return R()
        raise ConnectionError("connection failed")

    monkeypatch.setattr(news, "get", fake_get)
    monkeypatch.setattr(news, "FEEDS", [f for f in news.FEEDS if f[0] == "News24"])
    monkeypatch.setattr(news, "_robots_allow", lambda url: False)
    out = news.fetch(now)
    st = out["feeds"][0]
    assert st["ok"] and st["route"].startswith("fallback 2") and st["items"] == 1
    assert out["items"][0]["title"] == "Retailer hit by ransomware attack"
