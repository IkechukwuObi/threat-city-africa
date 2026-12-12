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
