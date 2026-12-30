/**
 * The headline lane for the city view: the biggest breaking security stories, South Africa first.
 * News is the slow lane. A headline is shown and read out, and it feeds the call and the skeptic
 * check, but it never opens a case or wakes anyone on its own.
 *
 * Sources are the live news file (news.json) and the breach findings on the desk (events.json).
 * Nothing here is invented: a story is pinned to a city only when its own title or summary names a
 * place in that city's metro or province, or a well known organisation whose head office is there,
 * and the pin says how precise that is.
 */
import type { ThreatEvent } from "./types";

export type NewsItem = {
  id: string;
  title: string;
  summary?: string;
  url: string;
  outlet: string;
  published?: string;
  sa?: boolean;
  sa_confidence?: string;
  official?: boolean;
  topic?: string;
};

export type Place = {
  city: "jhb" | "cpt" | "dbn";
  name: string;
  lng: number;
  lat: number;
  /** True for a named town or suburb; false when the story names only the province or metro. */
  exact: boolean;
  /** Set when the place comes from the organisation the story names: its head office area. */
  org?: string;
};

export type Headline = {
  id: string;
  title: string;
  summary: string;
  outlet: string;
  url: string | null;
  published: string | null;
  sa: boolean;
  place: Place | null;
  score: number;
  /** Other outlets carrying the same story. */
  also: string[];
  eventId?: string;
};

// Real coordinates. Province names pin to the metro centre and say so.
const PLACES: { re: RegExp; place: Place }[] = [
  { re: /\bsoweto\b/i, place: { city: "jhb", name: "Soweto", lng: 27.854, lat: -26.2485, exact: true } },
  { re: /\bsandton\b/i, place: { city: "jhb", name: "Sandton", lng: 28.0567, lat: -26.1076, exact: true } },
  { re: /\brandburg\b/i, place: { city: "jhb", name: "Randburg", lng: 28.0064, lat: -26.0936, exact: true } },
  { re: /\bmidrand\b/i, place: { city: "jhb", name: "Midrand", lng: 28.1263, lat: -25.9992, exact: true } },
  { re: /\broodepoort\b/i, place: { city: "jhb", name: "Roodepoort", lng: 27.8725, lat: -26.1625, exact: true } },
  { re: /\b(ekurhuleni|germiston)\b/i, place: { city: "jhb", name: "Ekurhuleni", lng: 28.1772, lat: -26.2309, exact: true } },
  { re: /\bcenturion\b/i, place: { city: "jhb", name: "Centurion", lng: 28.1894, lat: -25.8603, exact: true } },
  { re: /\b(pretoria|tshwane)\b/i, place: { city: "jhb", name: "Pretoria", lng: 28.2293, lat: -25.7479, exact: true } },
  { re: /\b(johannesburg|joburg|jozi|city power)\b/i, place: { city: "jhb", name: "Johannesburg", lng: 28.0473, lat: -26.2041, exact: true } },
  { re: /\bgauteng\b/i, place: { city: "jhb", name: "Gauteng", lng: 28.0458, lat: -26.2036, exact: false } },
  { re: /\bkhayelitsha\b/i, place: { city: "cpt", name: "Khayelitsha", lng: 18.6775, lat: -34.0403, exact: true } },
  { re: /\bmitchells plain\b/i, place: { city: "cpt", name: "Mitchells Plain", lng: 18.6181, lat: -34.0442, exact: true } },
  { re: /\bbellville\b/i, place: { city: "cpt", name: "Bellville", lng: 18.6292, lat: -33.9022, exact: true } },
  { re: /\bstellenbosch\b/i, place: { city: "cpt", name: "Stellenbosch", lng: 18.8602, lat: -33.9321, exact: true } },
  { re: /\bcape town\b/i, place: { city: "cpt", name: "Cape Town", lng: 18.4241, lat: -33.9249, exact: true } },
  { re: /\bwestern cape\b/i, place: { city: "cpt", name: "Western Cape", lng: 18.4232, lat: -33.9188, exact: false } },
  { re: /\bumhlanga\b/i, place: { city: "dbn", name: "Umhlanga", lng: 31.0844, lat: -29.727, exact: true } },
  { re: /\bpinetown\b/i, place: { city: "dbn", name: "Pinetown", lng: 30.8667, lat: -29.8167, exact: true } },
  { re: /\bumlazi\b/i, place: { city: "dbn", name: "Umlazi", lng: 30.8833, lat: -29.97, exact: true } },
  { re: /\bpietermaritzburg\b/i, place: { city: "dbn", name: "Pietermaritzburg", lng: 30.3794, lat: -29.6006, exact: true } },
  { re: /\b(durban|ethekwini)\b/i, place: { city: "dbn", name: "Durban", lng: 31.0218, lat: -29.8587, exact: true } },
  { re: /\b(kwazulu-natal|kwazulu natal|kzn)\b/i, place: { city: "dbn", name: "KwaZulu-Natal", lng: 31.0226, lat: -29.8592, exact: false } },
];

/** Well known South African organisations and the suburb or town of their public head office, so
 * a story about one lands where that organisation is, not at a made up spot (Ike, 28 Dec: alerts
 * must sit at the real locations of the day's cases). Suburb level only: the pin says it is the
 * head office area, not where an attack happened. */
const ORG_AT = (at: string) => PLACES.find((p) => p.place.name === at)!.place;
const ORGS: { re: RegExp; org: string; at: string }[] = [
  { re: /\bstandard bank\b/i, org: "Standard Bank", at: "Johannesburg" },
  { re: /\babsa\b/i, org: "Absa", at: "Johannesburg" },
  { re: /\btransnet\b/i, org: "Transnet", at: "Johannesburg" },
  { re: /\b(fnb|first national bank|firstrand)\b/i, org: "FNB", at: "Sandton" },
  { re: /\bnedbank\b/i, org: "Nedbank", at: "Sandton" },
  { re: /\bdiscovery (?:health|bank|limited|vitality|insure|life)\b/i, org: "Discovery", at: "Sandton" },
  { re: /\bnetcare\b/i, org: "Netcare", at: "Sandton" },
  { re: /\bvodacom\b/i, org: "Vodacom", at: "Midrand" },
  { re: /\bmtn\b/i, org: "MTN", at: "Roodepoort" },
  { re: /\btelkom\b/i, org: "Telkom", at: "Centurion" },
  { re: /\b(sars|south african revenue service)\b/i, org: "SARS", at: "Pretoria" },
  { re: /\bcapitec\b/i, org: "Capitec", at: "Stellenbosch" },
  { re: /\bsanlam\b/i, org: "Sanlam", at: "Bellville" },
  { re: /\bold mutual\b/i, org: "Old Mutual", at: "Cape Town" },
];

/** The first place a story names in its own words, title before summary; null when it names none.
 * The fact checker uses this one: a head office worked out from an organisation is not a place the
 * story names. */
export function namedPlaceOf(title: string, summary = ""): Place | null {
  for (const text of [title, summary])
    for (const p of PLACES) if (p.re.test(text)) return p.place;
  return null;
}

/** Where to pin a story on the map: the first place it names; then the head office area of an
 * organisation it names (marked with org); null when it names neither. */
export function placeOf(title: string, summary = ""): Place | null {
  const named = namedPlaceOf(title, summary);
  if (named) return named;
  for (const text of [title, summary])
    for (const o of ORGS) if (o.re.test(text)) {
      const base = ORG_AT(o.at);
      return { ...base, name: base.name, exact: true, org: o.org };
    }
  return null;
}

// A story has to be about security to lead the city: "vulnerable girls" or a social media bill is not.
const SECURITY = /\b(cyber\w*|hack\w*|breach\w*|ransomware|malware|exploit(?!ation)\w*|zero-day|phishing|scam\w*|fraud\w*|leak\w*|backdoor|ddos|botnet|stolen|spyware|trojan|credential\w*|identity theft|flaw\w*|cve-\d+|compromis\w*|extortion|outage|security incidents?|cyber incidents?)\b/i;
const BIG = /\b(ransomware|cyberattack|cyber-attack|cyber attack|hacked|hackers?|breach\w*|backdoor|zero-day|exploit(?!ation)\w*|wiper|extortion|offline|shut|disrupt\w*)\b/i;
const SCALE = /\b(million|billion|record|nationwide|government|state|ports?|bank\w*|hospital\w*|airport|municipal\w*|department|ministry|power|telecom\w*|\d{2,3}[,.]?\d{3}[,.]?\d{3})\b/i;
const CYBER = /\b(cyber\w*|hack\w*|breach\w*|ransomware|malware|backdoor|zero-day|exploited|vulnerabilit\w*|flaws?|cve-\d+|data (?:leak|theft|stolen|exposed)|stolen data|ddos|botnet|spyware|wiper|phishing)\b/i;
const MINOR = /\b(scam\w*|fraud\w*)\b/i;
const COURT = /\b(bail|pleads?|guilty|sentenced|court|accused|arrested|appear\w*)\b/i;

// "Breach of contract" is not a data breach.
const NOT_CYBER = /\bbreach(?:es)? of (?:contract|duty|trust|promise|the peace)\b/gi;
export const isSecurity = (title: string, summary = "") =>
  SECURITY.test(`${title} ${summary}`.replace(NOT_CYBER, ""));

/** How big a story is: what happened, how large, how close to home, how fresh. */
export function scoreOf(h: { title: string; summary: string; sa: boolean; place: Place | null; official?: boolean; published: string | null }, now: number): number {
  const t = `${h.title} ${h.summary}`;
  let s = 0;
  // Size only counts for a cyber story: "fraudsters exploit a housing shortage" is not a hack.
  const cyber = CYBER.test(t);
  if (cyber && BIG.test(t)) s += 3;
  if (cyber && SCALE.test(t)) s += 2;
  if (MINOR.test(t)) s += 1;
  if (COURT.test(h.title)) s -= 1.5;
  if (h.sa) s += 4;
  if (h.place) s += 1;
  if (h.official) s += 1;
  const at = h.published ? Date.parse(h.published) : NaN;
  if (Number.isFinite(at)) s -= Math.max(0, (now - at) / 3_600_000) / 12;
  return Math.round(s * 100) / 100;
}

// Names that two different stories can share without being the same story.
const COMMON = new Set(
  "South Africa African Africans Analysis Warning Query Then Relief Fraud Finance Data Breach Breaches Cyber Security Hackers Hacked Customers Users The This That With From After Over Into Their Your Says Said New News Report Reports Latest Update Million Billion Record Government State Police Gauteng Johannesburg Cape Town Durban".split(
    " ",
  ).map((w) => w.toLowerCase()),
);
const entities = (title: string) =>
  new Set(
    (title.match(/\b[A-Z][A-Za-z0-9&'’-]{3,}\b/g) ?? [])
      .map((w) => w.replace(/['’]s$/, "").toLowerCase())
      .filter((w) => !COMMON.has(w)),
  );

/** One list of headlines, biggest first, one entry per story. */
export function rankHeadlines(news: NewsItem[], events: ThreatEvent[], now = Date.now()): Headline[] {
  const raw: Headline[] = [];
  for (const n of news) {
    const summary = n.summary ?? "";
    if (!n.title || !isSecurity(n.title, summary)) continue;
    const sa = !!n.sa && (n.sa_confidence === "certain" || n.sa_confidence === "high" || n.sa_confidence === undefined);
    const place = sa ? placeOf(n.title, summary) : null;
    const url = typeof n.url === "string" && n.url.startsWith("https://") ? n.url : null;
    const published = n.published ?? null;
    raw.push({ id: `n-${n.id}`, title: n.title, summary, outlet: n.outlet, url, published, sa, place, also: [], score: scoreOf({ title: n.title, summary, sa, place, official: n.official, published }, now) });
  }
  for (const e of events) {
    if (e.kind !== "breach" || (e as { lane?: string }).lane === "fraud") continue;
    const summary = e.detail ?? "";
    if (!isSecurity(e.title, summary)) continue;
    const sa = e.iso2 === "ZA";
    const place = sa ? placeOf(e.title, summary) : null;
    const url = e.source_url?.startsWith("https://") ? e.source_url : null;
    const published = e.first_seen ?? e.observed_at ?? null;
    raw.push({ id: `b-${e.id}`, title: e.title, summary, outlet: e.source_name, url, published, sa, place, also: [], eventId: e.id, score: scoreOf({ title: e.title, summary, sa, place, published }, now) + 0.5 });
  }
  raw.sort((a, b) => b.score - a.score);
  const out: Headline[] = [];
  const keys: Set<string>[] = [];
  for (const h of raw) {
    const ents = entities(h.title);
    const same = out.findIndex((o, i) => {
      if (o.title.toLowerCase() === h.title.toLowerCase()) return true;
      for (const w of ents) if (keys[i].has(w)) return true;
      return false;
    });
    if (same >= 0) {
      const o = out[same];
      if (h.outlet && h.outlet !== o.outlet && !o.also.includes(h.outlet)) o.also.push(h.outlet);
      if (!o.place && h.place) o.place = h.place;
      if (!o.eventId && h.eventId) o.eventId = h.eventId;
      for (const w of ents) keys[same].add(w);
      continue;
    }
    out.push({ ...h, also: [] });
    keys.push(ents);
  }
  return out;
}

/** How long a story counts as breaking: six hours from when it was published or first seen. */
export const BREAKING_MS = 6 * 3600 * 1000;

/**
 * The breaking news strip shows only real breaking news: a South African story published in the
 * last six hours, or a critical finding first seen in the last six hours. Anything older, or with
 * no time on it, is not breaking, so on a quiet night the strip does not show at all.
 */
export function isBreakingHeadline(h: { sa: boolean; published: string | null }, now = Date.now()): boolean {
  if (!h.sa || !h.published) return false;
  const t = Date.parse(h.published);
  return Number.isFinite(t) && t <= now + 5 * 60000 && now - t <= BREAKING_MS;
}

/** Breaking news (Ike, 29 Dec: "only pop up if there is a breaking news"): a South African finding,
 * high or critical, first seen in the last six hours. A flaw abroad with no South African link never is. */
export function isBreakingFinding(e: { severity: string; iso2?: string | null; first_seen?: string; observed_at?: string }, now = Date.now()): boolean {
  if ((e.severity !== "critical" && e.severity !== "high") || e.iso2 !== "ZA") return false;
  const seen = e.first_seen ?? e.observed_at;
  if (!seen) return false;
  const t = Date.parse(seen);
  return Number.isFinite(t) && t <= now + 5 * 60000 && now - t <= BREAKING_MS;
}
