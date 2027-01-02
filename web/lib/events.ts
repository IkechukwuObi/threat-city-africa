import type { Events, Severity, ThreatEvent } from "./types";

export const SEVERITY_COLOR: Record<Severity, string> = {
  critical: "#ff3344",
  high: "#ffb020",
  medium: "#4fd8ff",
};

export const KIND_LABEL: Record<ThreatEvent["kind"], string> = {
  wave: "Threat surge",
  home: "Local exposure",
  network: "Reconnaissance",
  exploited: "Known exploited vulnerability",
  breach: "Reported breach",
};

/** The label for one event: a Fraud and corruption story is never called a breach (2 Jan). */
export function kindLabel(e: Pick<ThreatEvent, "kind" | "lane">): string {
  return e.kind === "breach" && e.lane === "fraud" ? "Fraud and corruption report" : KIND_LABEL[e.kind];
}

/** The headline events in order, skipping any id that is missing from the list. */
export function headlineEvents(ev: Events | null): ThreatEvent[] {
  if (!ev) return [];
  const byId = new Map(ev.events.map((e) => [e.id, e]));
  const rank = { critical: 0, high: 1, medium: 2 } as const;
  // Always open with the most critical finding, then by score.
  const picked = ev.headline
    .map((id) => byId.get(id))
    .filter((e): e is ThreatEvent => !!e);
  // Each story once, and real news (exploited flaws, breaches) ahead of
  // blocklist counts, which belong in the feed rather than the headlines.
  const story = (e: ThreatEvent) => e.kind === "exploited" || (e.kind === "breach" && e.lane !== "fraud");
  const extra = ev.events.filter((e) => story(e) && !picked.includes(e));
  // Two flaws in one vendor's products read as the same story on a tile.
  const key = (e: ThreatEvent) =>
    e.kind === "exploited" && e.title ? e.title.split(" ")[0].toLowerCase() : (e.title ?? e.id);
  const home = (e: ThreatEvent) => (e.country === "South Africa" || e.iso2 === "ZA" ? 1 : 0);
  const seen = new Set<string>();
  return [...picked, ...extra]
    .filter((e) => (seen.has(key(e)) ? false : (seen.add(key(e)), true)))
    .sort(
      (a, b) =>
        Number(story(b)) - Number(story(a)) ||
        home(b) - home(a) ||
        rank[a.severity] - rank[b.severity] ||
        b.score - a.score,
    )
    .slice(0, Math.max(ev.headline.length, 3));
}

export function place(e: ThreatEvent): string {
  if (e.global) return "Global";
  if (e.precision === "province" && e.region)
    return `${e.region}, South Africa`;
  if (e.precision === "city" && e.city)
    return `${e.city}, ${e.country ?? ""}`.replace(/, $/, "");
  return e.country ?? "Unknown";
}

export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
};

/** How precisely an event is placed, in plain words for the map and the card. */
export function precisionNote(e: ThreatEvent): {
  label: string;
  detail: string;
} {
  if (e.global)
    return {
      label: "Global",
      detail:
        "The flaw is attacked wherever the product runs, so there is no single place.",
    };
  if (e.precision === "province" && e.region) {
    const share = e.city_share
      ? `${Math.round(e.city_share * 100)}% of the flagged addresses`
      : "the flagged addresses";
    return {
      label: "Province level",
      detail: `${e.region} holds ${share}. South African addresses are shown no finer than a province, to protect the people behind them (POPIA).`,
    };
  }
  if (e.precision === "city" && e.city) {
    const share = e.city_share
      ? `${Math.round(e.city_share * 100)}% of the flagged ${e.kind === "network" ? "address ranges" : "addresses"}`
      : "the flagged addresses";
    return {
      label: "Closest area: city centre",
      detail: `No exact pinpoint exists for these sources. ${e.city}${e.region ? `, ${e.region}` : ""} is the most common location of ${share}, so the map takes you to its centre. IP geolocation goes no finer than a city, and hosting ranges resolve to the data centre.`,
    };
  }
  return {
    label: "Country level",
    detail:
      "These addresses could not be placed more precisely than the country, so the map shows the country.",
  };
}

/** Only https links to the sources the pipeline reads may leave the page. */
const ALLOWED_HOSTS = [
  "lists.blocklist.de",
  "www.blocklist.de",
  "rules.emergingthreats.net",
  "feeds.dshield.org",
  "isc.sans.edu",
  "nvd.nist.gov",
  "www.cisa.gov",
  // News and breach reports behind breach cases.
  "mybroadband.co.za",
  "www.itweb.co.za",
  "techcentral.co.za",
  "businesstech.co.za",
  "www.news24.com",
  "news.google.com",
  "www.dailymaverick.co.za",
  "www.moneyweb.co.za",
  "www.timeslive.co.za",
  "databreaches.net",
  "haveibeenpwned.com",
  "www.bleepingcomputer.com",
  "therecord.media",
  "www.securityweek.com",
  "thehackernews.com",
  "inforegulator.org.za",
  "www.sabric.co.za",
  "csirt.sanren.ac.za",
  "www.gov.za",
  "www.bbc.co.uk",
  "www.bbc.com",
];

export function safeSourceUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && ALLOWED_HOSTS.includes(u.hostname)
      ? u.toString()
      : null;
  } catch {
    return null;
  }
}

/** Professional names for the behaviour each block list records. Keys are the pipeline's finding categories. */
export const CATEGORY_LABEL: Record<string, string> = {
  "SSH brute force": "SSH brute force",
  "Login brute force": "Credential brute force",
  "Web attack": "Web application exploitation",
  "Mail abuse": "Mail server abuse",
  "Compromised host": "Compromised host activity",
  Scanning: "Network reconnaissance",
  "Exploited vulnerability": "Vulnerability exploitation",
};

export const categoryLabel = (c: string) => CATEGORY_LABEL[c] ?? c;

/** One colour per attack type, used by the arcs, the inbound panel and the legend. No violet. */
export const CATEGORY_COLOR: Record<string, string> = {
  "SSH brute force": "#ffb547",
  "Login brute force": "#ff7a59",
  "Web attack": "#4fd8ff",
  "Mail abuse": "#3ee0a6",
  "Compromised host": "#ff4f6a",
};
export const categoryColor = (c?: string) =>
  (c && CATEGORY_COLOR[c]) || "#9fb0c6";

/** Who is exposed, by the service an attack type goes after. The feeds record behaviour, not victims. */
const EXPOSED: Record<string, string> = {
  "SSH brute force": "Servers and cloud hosts with SSH open to the internet",
  "Login brute force":
    "Login pages such as webmail, VPN portals and admin panels",
  "Web attack": "Websites and web applications",
  "Mail abuse": "Mail servers",
  "Compromised host": "Any network these hosts can reach",
  Scanning: "Every internet facing service in range of the scan",
  "Exploited vulnerability": "Organisations running the affected product",
};
export function exposure(e: ThreatEvent): string {
  if (e.kind === "network") return EXPOSED.Scanning;
  if (e.kind === "exploited") return EXPOSED["Exploited vulnerability"];
  return EXPOSED[e.category] ?? "Internet facing services";
}
