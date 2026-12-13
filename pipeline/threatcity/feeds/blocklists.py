"""Open attack source lists. Each is fetched from its maintainer first, then from the
FireHOL GitHub mirror (firehol/blocklist-ipsets) if the maintainer cannot be reached.

Credits: blocklist.de (https://www.blocklist.de), Emerging Threats by Proofpoint
(https://rules.emergingthreats.net), FireHOL (https://iplists.firehol.org).
"""

from __future__ import annotations

from ..http import get
from ..ipaddr import normalise_ipv4

MIRROR = "https://raw.githubusercontent.com/firehol/blocklist-ipsets/master/"

# category is what the attackers on that list were caught doing; technique is MITRE ATT&CK
LISTS = [
    {
        "id": "blocklist_de_ssh",
        "url": "https://lists.blocklist.de/lists/ssh.txt",
        "mirror": "blocklist_de_ssh.ipset",
        "category": "SSH brute force",
        "technique": "T1110",
    },
    {
        "id": "blocklist_de_bruteforce",
        "url": "https://lists.blocklist.de/lists/bruteforcelogin.txt",
        "mirror": "blocklist_de_bruteforce.ipset",
        "category": "Login brute force",
        "technique": "T1110",
    },
    {
        "id": "blocklist_de_apache",
        "url": "https://lists.blocklist.de/lists/apache.txt",
        "mirror": "blocklist_de_apache.ipset",
        "category": "Web attack",
        "technique": "T1190",
    },
    {
        "id": "blocklist_de_mail",
        "url": "https://lists.blocklist.de/lists/mail.txt",
        "mirror": "blocklist_de_mail.ipset",
        "category": "Mail abuse",
        "technique": "T1110",
    },
    {
        "id": "et_compromised",
        "url": "https://rules.emergingthreats.net/blockrules/compromised-ips.txt",
        "mirror": "et_compromised.ipset",
        "category": "Compromised host",
        "technique": "T1584",
    },
    {
        # abuse.ch Feodo Tracker: botnet command and control servers that are active now.
        "id": "feodo_c2",
        "url": "https://feodotracker.abuse.ch/downloads/ipblocklist_recommended.txt",
        "mirror": "feodo.ipset",
        "category": "Botnet C2",
        "technique": "T1071",
    },
]

PRIORITY = [entry["category"] for entry in LISTS]


def parse_ips(text: str) -> list[str]:
    out = []
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        ip = normalise_ipv4(line.split()[0])
        if ip:
            out.append(ip)
    return out


def fetch_one(entry: dict) -> tuple[list[str], str]:
    try:
        ips = parse_ips(get(entry["url"], retries=2).text)
        if ips:
            return ips, "maintainer"
    except RuntimeError:
        pass
    return parse_ips(get(MIRROR + entry["mirror"]).text), "firehol mirror"


def fetch() -> dict:
    """One row per address, with every list it appears on. More lists means more reports."""
    by_ip: dict[str, dict] = {}
    feeds = []
    for entry in LISTS:
        ips, via = fetch_one(entry)
        feeds.append({"id": entry["id"], "category": entry["category"], "rows": len(ips), "via": via})
        for ip in ips:
            row = by_ip.setdefault(ip, {"ip": ip, "lists": [], "categories": [], "techniques": []})
            row["lists"].append(entry["id"])
            if entry["category"] not in row["categories"]:
                row["categories"].append(entry["category"])
            if entry["technique"] not in row["techniques"]:
                row["techniques"].append(entry["technique"])
    sources = []
    for row in by_ip.values():
        cats = sorted(row["categories"], key=PRIORITY.index)
        sources.append(
            {
                "ip": row["ip"],
                "attacks": len(row["lists"]),
                "targets": 0,
                "category": cats[0],
                "categories": ", ".join(cats),
                "techniques": ", ".join(sorted(row["techniques"])),
                "feed": ", ".join(row["lists"]),
                "first_seen": None,
                "last_seen": None,
            }
        )
    return {"sources": sources, "feeds": feeds}
