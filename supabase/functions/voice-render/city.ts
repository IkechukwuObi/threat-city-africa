/**
 * The city screen: tonight's real feed played over real cities. The cities, terrain and buildings
 * are real open data. The three marked towers in each city stand for a sector (a large bank, a
 * public hospital, a municipal office), never a named organisation: a real organisation is named
 * only when a public report names it, with the source linked. Two plain rules, shown on screen:
 *
 * - Traffic from a listed address (scans, brute force, web and mail attacks in the feeds) hits the
 *   shield and stops, because every address in the feed is on a public blocklist.
 * - A flaw that attackers are exploiting right now (the CISA catalogue) puts at risk any
 *   organisation that runs that product unpatched. The sector tower it lights up is the sector
 *   where that kind of system is common; no organisation's own systems are claimed.
 */
import type { Arc, ThreatEvent } from "./types.ts";
import type { Headline } from "./headlines.ts";
import { eventScope } from "./scope.ts";

export type Kind = "bank" | "hospital" | "municipality";

export type Building = {
  id: string;
  kind: Kind;
  name: string;
  lng: number;
  lat: number;
  height: number;
  /** Kinds of system common in this sector (a general pattern, not any organisation's inventory). */
  runs: { label: string; match: RegExp }[];
};

export type City = {
  id: string;
  name: string;
  center: [number, number];
  zoom: number;
  bearing: number;
  /** Compass sector (degrees from the centre) that is land, so stray hits never fall in the sea. */
  land: [number, number];
  buildings: Building[];
};

/** Wide enough to see hits land all over the city; a case flies in to street level. */
export const CITY_ZOOM = 10.3;
/** Below this zoom only the main areas are named; suburb and village names appear as you zoom in. */
export const SUBURB_ZOOM = 12.4;
/** South African towns this close to a city are drawn at their own (approximate) place. */
export const REGION_KM = 150;

/** The main areas of greater Johannesburg and Pretoria, named on the opening view. Real places,
 * labels only: no finding is placed by this list. Clicking one flies the camera there. */
export const MAIN_AREAS: { name: string; lat: number; lng: number }[] = [
  { name: "Sandton", lat: -26.1076, lng: 28.0567 },
  { name: "Randburg", lat: -26.0936, lng: 28.0064 },
  { name: "Rosebank", lat: -26.1458, lng: 28.0436 },
  { name: "Fourways", lat: -26.0140, lng: 28.0060 },
  { name: "Lonehill", lat: -26.0122, lng: 28.0256 },
  { name: "Kyalami", lat: -26.0045, lng: 28.0718 },
  { name: "Midrand", lat: -25.9992, lng: 28.1263 },
  { name: "Diepsloot", lat: -25.9330, lng: 27.9590 },
  { name: "Tembisa", lat: -25.9964, lng: 28.2268 },
  { name: "Centurion", lat: -25.8603, lng: 28.1894 },
  { name: "Kempton Park", lat: -26.1000, lng: 28.2333 },
  { name: "Edenvale", lat: -26.1410, lng: 28.1520 },
  { name: "Germiston", lat: -26.2309, lng: 28.1677 },
  { name: "Boksburg", lat: -26.2125, lng: 28.2626 },
  { name: "Benoni", lat: -26.1885, lng: 28.3206 },
  { name: "Alberton", lat: -26.2672, lng: 28.1222 },
  { name: "Soweto", lat: -26.2485, lng: 27.8540 },
  { name: "Roodepoort", lat: -26.1625, lng: 27.8725 },
  { name: "Krugersdorp", lat: -26.0855, lng: 27.7756 },
];
/** Real areas across each metro, used only to spread lines from abroad over the whole city so they
 * do not stack on one spot. Labels are never shown as where an attack happened: a blocklist names
 * the source addresses, not a victim, so the landing spot is only where the line is drawn. */
export const SPREAD_AREAS: Record<string, [number, number][]> = {
  jhb: MAIN_AREAS.map((a) => [a.lng, a.lat]),
  cpt: [
    [18.4241, -33.9249], [18.4466, -33.9285], [18.4719, -33.9381], [18.4766, -33.96], [18.4652, -33.9806],
    [18.4669, -34.0006], [18.6292, -33.903], [18.5833, -33.9], [18.55, -33.91], [18.5, -33.87],
    [18.49, -33.823], [18.647, -33.832], [18.68, -33.923], [18.62, -34.05], [18.677, -34.04],
    [18.505, -33.965], [18.57, -33.98], [18.45, -34.06], [18.699, -33.872],
  ],
  dbn: [
    [31.0, -29.85], [31.017, -29.827], [30.988, -29.871], [30.99, -29.88], [30.93, -29.838],
    [30.857, -29.817], [30.88, -29.91], [30.88, -29.97], [31.03, -29.79],
    [31.07, -29.727], [30.98, -29.7], [30.98, -29.74], [30.93, -29.87], [30.86, -30.05], [30.97, -29.92],
  ],
};

/** The middle of the whole metro (the centre of its real areas) and how far its areas reach, in
 * metres, so the intro camera can circle the entire city rather than the city centre. */
export function metroSpan(city: City): { centre: [number, number]; reachM: number } {
  const areas = SPREAD_AREAS[city.id] ?? [city.center];
  const lng = areas.reduce((t, a) => t + a[0], 0) / areas.length;
  const lat = areas.reduce((t, a) => t + a[1], 0) / areas.length;
  const reachM = Math.max(...areas.map((a) => distanceKm(lng, lat, a[0], a[1]) * 1000));
  return { centre: [lng, lat], reachM };
}

/** A spot across the city for one line, the same every time for the same key, a little off the
 * area's centre so lines into the same area do not sit on one point. */
/** Today's date in South Africa, so display spots change once a day, at midnight SAST. */
export function saDay(now = Date.now()): string {
  return new Date(now + 2 * 3600_000).toISOString().slice(0, 10);
}

export function spreadPoint(city: City, key: string): [number, number] {
  const areas = SPREAD_AREAS[city.id];
  if (!areas?.length) return districtPoint(city, key);
  const [lng, lat] = areas[Math.floor(h32(key + "a") * areas.length) % areas.length];
  return offset(lng, lat, 360 * h32(key + "j"), 150 + 450 * h32(key + "d"));
}

/** Satellite imagery is 10 m a pixel, sharp to about this zoom, so a fly-in stops here when it is on. */
export const SAT_STREET_ZOOM = 15.6;
export const STREET_ZOOM = 17.6;

const STACK: Record<Kind, { label: string; match: RegExp }[]> = {
  bank: [
    { label: "Palo Alto firewalls", match: /pan-os|palo alto/i },
    { label: "F5 BIG-IP gateways", match: /big-ip/i },
    { label: "Citrix NetScaler", match: /netscaler|citrix/i },
  ],
  hospital: [
    { label: "Fortinet firewalls", match: /forti/i },
    { label: "Linux servers", match: /linux kernel|^kernel$/i },
    { label: "Ivanti VPN", match: /ivanti|connect secure/i },
  ],
  municipality: [
    { label: "Exchange mail servers", match: /exchange server/i },
    { label: "Cisco mail gateway", match: /secure email|email gateway/i },
    { label: "TeamCity build server", match: /teamcity/i },
  ],
};

/** The sector a tower stands for, in words. */
const SECTOR: Record<Kind, string> = { bank: "large banks", hospital: "public hospitals", municipality: "municipal offices" };

const b = (
  id: string,
  kind: Kind,
  name: string,
  lat: number,
  lng: number,
  height: number,
): Building => ({
  id,
  kind,
  name,
  lat,
  lng,
  height,
  runs: STACK[kind],
});

/** Each marked tower stands for a sector in that city, not a named organisation or a real address. */
export const CITIES: City[] = [
  {
    id: "jhb",
    name: "Johannesburg",
    center: [28.0458, -26.2036],
    zoom: 15.1,
    bearing: -20,
    land: [0, 360],
    buildings: [
      b("jhb-bank", "bank", "A large Johannesburg bank", -26.2051, 28.0418, 150),
      b(
        "jhb-hosp",
        "hospital",
        "A Johannesburg public hospital",
        -26.1992,
        28.0482,
        70,
      ),
      b(
        "jhb-muni",
        "municipality",
        "A Gauteng municipal office",
        -26.2072,
        28.0497,
        60,
      ),
    ],
  },
  {
    id: "cpt",
    name: "Cape Town",
    center: [18.4232, -33.9188],
    zoom: 14.9,
    bearing: 200,
    land: [95, 290],
    buildings: [
      b("cpt-bank", "bank", "A large Cape Town bank", -33.9183, 18.4262, 130),
      b(
        "cpt-hosp",
        "hospital",
        "A Cape Town public hospital",
        -33.9246,
        18.4188,
        60,
      ),
      b(
        "cpt-muni",
        "municipality",
        "A Western Cape municipal office",
        -33.9214,
        18.4306,
        55,
      ),
    ],
  },
  {
    id: "dbn",
    name: "Durban",
    center: [31.0226, -29.8592],
    zoom: 15.0,
    bearing: 70,
    land: [185, 355],
    buildings: [
      b("dbn-bank", "bank", "A large Durban bank", -29.8574, 31.0242, 120),
      b("dbn-hosp", "hospital", "A Durban public hospital", -29.8622, 31.0172, 60),
      b(
        "dbn-muni",
        "municipality",
        "A KwaZulu-Natal municipal office",
        -29.8597,
        31.0293,
        55,
      ),
    ],
  },
];

/** The city the intro opens on: it changes every day, in the order Johannesburg, Cape Town, Durban,
 * by the date in Johannesburg. 19 December 2026 is Johannesburg, the 20th Cape Town, the 21st Durban. */
export function cityOfTheDay(now: Date = new Date()): City {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Johannesburg", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const day = Math.floor(Date.UTC(get("year"), get("month") - 1, get("day")) / 86_400_000);
  const start = Math.floor(Date.UTC(2026, 11, 19) / 86_400_000);
  const n = CITIES.length;
  return CITIES[(((day - start) % n) + n) % n];
}

export type Shot = {
  id: string;
  /** Where the line starts: the attackers' country when the feed knows it. */
  from: { name: string | null; lng: number | null; lat: number | null };
  /** True when the attackers are inside South Africa: the line starts at that place, not at the border. */
  domestic?: boolean;
  target: Building;
  outcome: "stopped" | "through";
  caption: string;
  /** Why, in one short plain sentence. */
  why: string;
  source: { label: string; url: string } | null;
  /** Where it lands: a tower, or a street somewhere in the city. */
  land: { lng: number; lat: number; z: number; label: string };
  /** For the alert card. */
  severity: "critical" | "high" | "medium" | null;
  technique: string;
  confidence: string;
  action: string;
  /** The news anchor's one line: what happened, where, who it hurts. */
  anchor: string;
  /** Line weight, from the attack count. */
  weight: number;
  /** The finding behind it on the desk, so its case and owner can be shown. */
  eventId?: string;
  /** Where the pin goes: a real South African place when the source gives one, else where it landed. */
  pin: { lng: number; lat: number; label: string };
  /** What the alert is: a headline, an exploited flaw, or blocklist traffic from abroad or home. */
  kind?: "headline" | "flaw" | "home" | "traffic" | "noise";
  /** False for a headline that names no place in this city: it is read out but not drawn on the map. */
  mapped?: boolean;
  /** For a headline: who reported it, when, and how far it reaches. */
  news?: { outlet: string; published: string | null; also: string[]; scope: "here" | "sa" | "global" };
};

/** Headlines as alerts for one city, biggest first: stories that name a place in this city, then
 * South African stories, then the world. Headlines never open a case or wake anyone; they lead
 * the screen because they are the news, and they feed the call and the skeptic check. */
export function headlineShots(city: City, heads: Headline[], max = 8, stamp: string = saDay()): Shot[] {
  const scope = (h: Headline): "here" | "sa" | "global" =>
    h.place?.city === city.id ? "here" : h.sa ? "sa" : "global";
  // The biggest story leads. A story that names this city gets a lift, not an automatic first place.
  const pick = heads
    .map((h, i) => ({ h, i, s: scope(h), w: h.score + (scope(h) === "here" ? 1.5 : 0) }))
    .sort((a, b) => b.w - a.w || a.i - b.i)
    .slice(0, max);
  const target = city.buildings[0];
  return pick.map(({ h, s }) => {
    const here = s === "here" && h.place;
    // A story that names no place here still gets a pin, so the map leads with the news: it sits at
    // a real area of the city for display, and its card says the spot is not where it happened.
    // A story with no place here moves to a new spot across the city on every data refresh (Ike, 29 Dec:
    // "the position should change per poll, like how the events fly in"), and its pin says "area only".
    const [lng, lat] = here ? [h.place!.lng, h.place!.lat] : spreadPoint(city, `news-${h.id}-${stamp}`);
    const label = here
      ? h.place!.org
        ? `${h.place!.org} head office area, ${h.place!.name}, not the exact spot`
        : h.place!.exact
        ? h.place!.name
        : `${h.place!.name}, the story names the province, not a street`
      : s === "sa"
        ? `Area only: a South African story, shown in ${city.name}, not where it happened`
        : `Area only: a world story, shown in ${city.name}, not where it happened`;
    const also = h.also.length ? ` Also reported by ${h.also.slice(0, 3).join(", ")}.` : "";
    const lead = s === "here" ? (h.place!.org ? `${h.place!.org} head office area, ${h.place!.name}` : `In ${h.place!.name}`) : s === "sa" ? "South Africa" : "Global";
    return {
      id: `n-${city.id}-${h.id}`,
      from: { name: null, lng: null, lat: null },
      target,
      outcome: "stopped" as const,
      caption: `${lead}: ${h.title}`,
      why: `A news report from ${h.outlet}.${also} News is the slow lane: it adds context to the call and the skeptic check, and never wakes anyone on its own.`,
      source: h.url ? { label: h.outlet, url: h.url } : null,
      eventId: h.eventId,
      pin: { lng, lat, label },
      land: { lng, lat, z: 0, label },
      severity: null,
      technique: "A news report, not mapped to an attack technique",
      confidence: `Reported by ${h.outlet}${h.also.length ? ` and ${h.also.length} more` : ""}`,
      action: "Read the story. If it names a supplier, system or bank you use, check your own exposure.",
      anchor: `${h.outlet} reports: ${h.title}.${s === "here" ? (h.place!.org ? ` The pin is at the ${h.place!.org} head office area in ${h.place!.name}, not a place the report names.` : ` It names ${h.place!.name}.`) : ""}`,
      weight: 1,
      kind: "headline" as const,
      mapped: true,
      news: { outlet: h.outlet, published: h.published, also: h.also, scope: s },
    };
  });
}

/** The public list behind each kind of traffic, so every line links to its source. */
const CATEGORY_SOURCE: Record<string, { label: string; url: string }> = {
  "SSH brute force": {
    label: "blocklist.de SSH list",
    url: "https://lists.blocklist.de/lists/ssh.txt",
  },
  "Login brute force": {
    label: "blocklist.de login list",
    url: "https://lists.blocklist.de/lists/bruteforcelogin.txt",
  },
  "Web attack": {
    label: "blocklist.de web attack list",
    url: "https://lists.blocklist.de/lists/apache.txt",
  },
  "Mail abuse": {
    label: "blocklist.de mail list",
    url: "https://lists.blocklist.de/lists/mail.txt",
  },
};
const FALLBACK_SOURCE = {
  label: "blocklist.de",
  url: "https://www.blocklist.de",
};

const h32 = (s: string) => {
  let x = 2166136261;
  for (let i = 0; i < s.length; i++)
    x = Math.imul(x ^ s.charCodeAt(i), 16777619);
  return (x >>> 0) / 4294967296;
};

/** A street somewhere in the city, the same one every time for the same key, never in the sea. */
/** Bearing from the city centre toward a source, for where its line comes in. */
export function arrivalBearing(city: City, lng: number | null, lat: number | null): number {
  if (lng == null || lat == null) return (city.land[0] + city.land[1]) / 2;
  return bearingTo(city.center[0], city.center[1], lng, lat);
}

/** Keep a bearing inside the city's land sector so nothing lands in the sea. */
export function clampToLand(city: City, brg: number): number {
  const [a, b2] = city.land;
  const x = ((brg % 360) + 360) % 360;
  if (x >= a && x <= b2) return x;
  if (x + 360 >= a && x + 360 <= b2) return x + 360;
  const d = (y: number) => Math.min(Math.abs(y - x), 360 - Math.abs(y - x));
  return d(a) <= d(b2) ? a : b2;
}

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
function compass(brg: number): string {
  return COMPASS[Math.round((((brg % 360) + 360) % 360) / 45) % 8];
}

export function districtPoint(city: City, key: string): [number, number] {
  const [a, b2] = city.land;
  const brg = a + (b2 - a) * h32(key + "b");
  const metres = 700 + 3300 * Math.sqrt(h32(key + "m"));
  return offset(city.center[0], city.center[1], brg, metres);
}

const TECHNIQUE: Record<string, string> = {
  T1190: "Exploit public-facing application (T1190)",
  T1110: "Brute force (T1110)",
  T1595: "Active scanning (T1595)",
  T1566: "Phishing (T1566)",
};
const tech = (id?: string) => (id ? (TECHNIQUE[id] ?? id) : "Not mapped");

const STOP_ACTION: Record<string, string> = {
  "Web attack":
    "Keep the web firewall rules current and watch logs for the same addresses.",
  "Mail abuse":
    "Keep mail filtering strict and report the senders to the blocklist.",
  "SSH brute force":
    "Turn off password logins on servers and use keys with two-factor sign in.",
  Scanning:
    "Close ports that do not need to be open and keep the blocklist current.",
  Phishing: "Warn staff and block the sending domains at the mail gateway.",
  Malware:
    "Block the addresses at the edge and check endpoints for the same indicators.",
};

const TARGET_OF: Record<string, Kind> = {
  "Web attack": "bank",
  "Mail abuse": "municipality",
  "SSH brute force": "hospital",
  Scanning: "hospital",
  Phishing: "bank",
  Malware: "municipality",
};

const PLAIN: Record<string, string> = {
  "Web attack": "Web attacks",
  "Mail abuse": "Spam and mail attacks",
  "SSH brute force": "Password guessing",
  Scanning: "Scans looking for open doors",
  Phishing: "Phishing",
  Malware: "Malware traffic",
};

const n = (x: number) => x.toLocaleString("en-ZA");

/** Tonight's shots for one city, built from the latest refresh: traffic lands all over the city
 * (stopped at the edge), flaws go at the towers (through when a tower runs the product). */
export function shotsFor(
  city: City,
  arcs: Arc[],
  events: ThreatEvent[],
  techniques: Record<string, string> = {},
  heads: Headline[] = [],
  stamp: string = saDay(),
): Shot[] {
  const byKind = (k: Kind) =>
    city.buildings.find((x) => x.kind === k) ?? city.buildings[0];
  const top = [...arcs]
    .filter((a) => a.iso2 !== "ZA")
    .sort((x, y) => y.attacks - x.attacks)
    .slice(0, 10);
  const most = top[0]?.attacks || 1;
  const traffic: Shot[] = top.flatMap((a, i) => {
    const cat = a.category ?? "Scanning";
    const target = byKind(
      TARGET_OF[cat] ?? (["bank", "hospital", "municipality"] as Kind[])[i % 3],
    );
    const weight = Math.max(0.25, Math.sqrt(a.attacks / most));
    // Bigger sources throw more lines: one at the tower they go for, more at streets across the city.
    const volleys = 1 + Math.min(3, Math.round(weight * 3));
    // The finding on the desk for the same country and behaviour gives the city and the exact list.
    const wave = events.find(
      (e) => e.kind === "wave" && e.iso2 === a.iso2 && e.category === cat,
    );
    // Abroad the place stays the country: IP geolocation lands on data centre towns, not attackers.
    const whence = a.name;
    const url = wave?.source_url?.startsWith("https://")
      ? wave.source_url
      : null;
    const source = url
      ? { label: wave?.source_name || "blocklist.de", url }
      : (CATEGORY_SOURCE[cat] ?? FALLBACK_SOURCE);
    // No building is hit: the line comes in from the side of the city the source country lies on,
    // and lands at the city's edge on that side, because a blocklist names addresses, not victims.
    // Each line lands at its own spot across the metro (see spreadPoint), so the city fills up
    // instead of one edge; the line still comes in from the side the source country lies on.
    return Array.from({ length: volleys }, (_, k) => {
      const atTower = false;
      const [lng, lat] = spreadPoint(city, `${a.iso2}-${cat}-${k}-${stamp}`);
      const where = `a spot in ${city.name}`;
      return {
        id: `t-${city.id}-${a.iso2}-${k}`,
        from: { name: a.name, lng: a.startLng, lat: a.startLat },
        target,
        outcome: "stopped" as const,
        caption: `${n(a.sources)} addresses in ${whence} are listed for ${(PLAIN[cat] ?? cat).toLowerCase()}, drawn to ${where} for the map.`,
        why: `Stopped. These ${n(a.sources)} addresses are on a public blocklist now, so an edge that uses the list drops them. The line shows where they sit, not a confirmed attack on this city.`,
        source,
        eventId: wave?.id,
        pin: { lng, lat, label: where },
        land: { lng, lat, z: atTower ? target.height * 0.8 : 0, label: where },
        severity: null,
        technique: tech(techniques[cat]),
        confidence: `High: ${n(a.sources)} listed addresses in the latest feeds`,
        action: STOP_ACTION[cat] ?? STOP_ACTION.Scanning,
        kind: "traffic" as const,
        anchor: `${n(a.sources)} addresses in ${whence} are on the latest blocklists for ${(PLAIN[cat] ?? cat).toLowerCase()}. The line is drawn to ${where}; a blocklist would stop them.`,
        weight,
      };
    });
  });
  // Attack traffic from addresses inside South Africa starts where DB-IP places those addresses:
  // the town (approximate, an ISP location), for every town with at least three listed addresses.
  // A town in this city's region (within REGION_KM, all of Gauteng and the Vaal from Johannesburg)
  // lands where DB-IP puts it; a town further away comes in from the city's edge on its side.
  const home: Shot[] = events
    .filter((e) => e.kind === "home" && e.iso2 === "ZA" && e.lat != null && e.lng != null)
    .slice(0, 1)
    .flatMap((e) => {
      const cat = e.category || "Scanning";
      const target = byKind(TARGET_OF[cat] ?? "municipality");
      const url = e.source_url?.startsWith("https://") ? e.source_url : null;
      const source = url ? { label: e.source_name || "blocklist.de", url } : (CATEGORY_SOURCE[cat] ?? FALLBACK_SOURCE);
      const towns = (e.towns ?? []).filter((t) => t.n >= 3).slice(0, 8);
      const spots = towns.length
        ? towns
        : [{ town: e.region ?? "South Africa", province: e.region ?? "", lat: e.lat as number, lng: e.lng as number, n: e.metric ?? 0 }];
      const most = Math.max(1, ...spots.map((t) => t.n));
      return spots.map((t, k) => {
        const km = distanceKm(city.center[0], city.center[1], t.lng, t.lat);
        // With no town list (an older file), the province point is used as it is.
        const inCity = !towns.length || km <= REGION_KM;
        const toward = arrivalBearing(city, t.lng, t.lat);
        // DB-IP's town is where the internet provider is registered, not where anything happened, and it is
        // the same every refresh (Ike, 29 Dec: "there's no way Tembisa keeps getting hit for the whole day").
        // So a town in this region is spread across the city, moving on every refresh, and marked area only.
        const [lng, lat] = inCity ? spreadPoint(city, `home-${e.id}-${t.town}-${stamp}`) : offset(city.center[0], city.center[1], clampToLand(city, toward), 2200);
        const placeName = towns.length ? `Area only: DB-IP puts these addresses with an internet provider in ${t.town}` : t.town;
        const where = inCity ? placeName : `the ${compass(toward)} edge of ${city.name}, facing ${t.town}`;
        const what = (PLAIN[cat] ?? cat).toLowerCase();
        return {
          id: `h-${city.id}-${e.id}-${k}`,
          from: { name: t.town, lng: t.lng, lat: t.lat },
          domestic: true,
          target,
          outcome: "stopped" as const,
          caption: `${n(t.n)} listed South African addresses in ${t.town} (approximate, ISP location), led by ${what}.`,
          why: "Stopped. These addresses are on a blocklist in the latest feed, so the edge drops them. DB-IP places them by the internet provider's town, which is approximate.",
          source,
          eventId: e.id,
          pin: { lng, lat, label: placeName },
          land: { lng, lat, z: 0, label: where },
          severity: null,
          technique: tech(techniques[cat] || e.technique),
          confidence: `High: ${n(t.n)} listed addresses DB-IP places in ${t.town}`,
          action: STOP_ACTION[cat] ?? STOP_ACTION.Scanning,
          kind: "home" as const,
          anchor: `${n(t.n)} South African addresses that DB-IP places in ${t.town}, an approximate ISP location, are on the latest blocklists. A blocklist would stop them.`,
          weight: Math.max(0.3, Math.sqrt(t.n / most) * 0.8),
        };
      });
    });
  // Spread the South African towns through the list, so they are not one block.
  home.forEach((h, i) => traffic.splice(Math.min(traffic.length, 1 + i * 2), 0, h));
  const flaws = events.filter((e) => e.kind === "exploited").slice(0, 6);
  const exploited: Shot[] = flaws.map((e, i) => {
    const product = e.title.replace(/ under active exploitation$/i, "");
    const hit = city.buildings
      .map((bld) => ({ bld, run: bld.runs.find((r) => r.match.test(product)) }))
      .find((x) => x.run);
    const target = hit?.bld ?? city.buildings[i % city.buildings.length];
    // Each flaw lands at its own place, so the view changes as new ones arrive. One that sector
    // runs strikes that sector's tower, on its own face and height when several hit the same tower.
    // One that finds nothing to break hits no building: it is pinned at its own real area of the
    // city for display, and its card says the flaw is not tied to a place.
    const sameTower = hit ? flaws.slice(0, i).filter((f) => city.buildings.find((bld) => bld.runs.some((r) => r.match.test(f.title)))?.id === target.id).length : 0;
    const face = offset(target.lng, target.lat, (city.bearing + 90 + sameTower * 120) % 360, sameTower ? 35 : 0);
    const open = spreadPoint(city, `flaw-${e.id}-${stamp}`);
    const spot = hit
      ? { lng: face[0], lat: face[1], z: target.height * (0.7 - 0.15 * (sameTower % 3)), label: target.name }
      : { lng: open[0], lat: open[1], z: 0, label: `${city.name}, lower risk, pinned for display, not where an attack happened` };
    const url = e.source_url?.startsWith("https://") ? e.source_url : null;
    const label = e.source_name || "CISA";
    return {
      id: `x-${city.id}-${e.id}`,
      from: { name: null, lng: null, lat: null },
      target,
      outcome: hit ? ("through" as const) : ("stopped" as const),
      caption: `Attackers are using a new flaw in ${product}.`,
      why: hit
        ? `At risk. ${label} confirms attacks on ${product}. ${hit.run!.label} are common in ${SECTOR[target.kind]}, so any ${city.name} organisation running ${product} unpatched is open to this now.`
        : `Lower risk here. ${label} confirms attacks on ${product}, which is not a system these sectors commonly run, but any ${city.name} organisation that runs it unpatched is exposed.`,
      source: url ? { label, url } : null,
      eventId: e.id,
      pin: { lng: spot.lng, lat: spot.lat, label: spot.label },
      land: spot,
      severity:
        e.severity === "critical" || e.severity === "high"
          ? e.severity
          : "medium",
      technique: tech(e.technique),
      confidence: `Confirmed: ${label} lists it as exploited in the wild`,
      action: `If you run ${product}, patch it today, then look for signs of compromise.`,
      anchor: hit
        ? `${label} confirms attackers are exploiting ${product}. It is common in ${SECTOR[target.kind]}, so any ${city.name} organisation running it unpatched is at risk now.`
        : `${label} confirms attackers are exploiting ${product}. Few ${city.name} banks, hospitals or municipalities run it, but anyone who does should patch now.`,
      weight: 1,
      kind: "flaw" as const,
    };
  });
  // Interleave so a got-through moment never sits at the very end of a long list.
  const out: Shot[] = [];
  for (let i = 0; i < Math.max(traffic.length, exploited.length); i++) {
    if (traffic[i]) out.push(traffic[i]);
    if (exploited[i]) out.push(exploited[i]);
  }
  // The headlines lead: the screen opens on the biggest breaking story, not the busiest blocklist.
  // Flaws come next, and blocklist traffic fills in after them.
  const news = headlineShots(city, heads);
  const flawsFirst = [...out.filter((x) => x.kind === "flaw"), ...out.filter((x) => x.kind !== "flaw")];
  return [...news, ...flawsFirst];
}

/** What the city view shows: headlines, then exploited flaws, then all blocklist and scanning
 * traffic folded into one background noise row. */
export function cityAlerts(
  city: City,
  arcs: Arc[],
  events: ThreatEvent[],
  techniques: Record<string, string> = {},
  heads: Headline[] = [],
  stamp: string = saDay(),
): Shot[] {
  // South Africa first (Ike, 29 Dec): a flaw leads the City view only when a South African source
  // links it to South Africa, the same rule as the desk.
  const saNews = heads.filter((h) => h.sa).map((h) => ({ title: h.title, summary: h.summary, outlet: h.outlet, url: h.url ?? "" }));
  const scoped = events.filter((e) => e.kind !== "exploited" || eventScope(e as never, saNews).ok);
  const all = shotsFor(city, arcs, scoped, techniques, heads, stamp);
  const lines = all.filter((x) => x.kind === "traffic" || x.kind === "home");
  const top = [...arcs].filter((a) => a.iso2 !== "ZA").sort((x, y) => y.attacks - x.attacks).slice(0, 10);
  const noise = noiseShot(city, lines, top, events);
  return [...all.filter((x) => x.kind === "headline" || x.kind === "flaw"), ...(noise ? [noise] : [])];
}

/** One row for all of the latest blocklist and scanning traffic, at the city's edge. */
function noiseShot(city: City, lines: Shot[], top: Arc[], events: ThreatEvent[]): Shot | null {
  const addrs = top.reduce((n, a) => n + (a.sources || 0), 0);
  const za = events.find((e) => e.kind === "home" && e.iso2 === "ZA");
  const scans = events.filter((e) => e.kind === "network").length;
  if (!lines.length && !addrs && !za) return null;
  const countries = new Set(top.map((a) => a.iso2)).size;
  // The edge it sits on moves round the city through the day, so it is not always in one spot.
  const turn = (new Date().getUTCHours() * 0.381966) % 1;
  const [lng, lat] = offset(city.center[0], city.center[1], clampToLand(city, city.land[0] + (city.land[1] - city.land[0]) * turn), 6500);
  const parts = [
    addrs ? `${n(addrs)} listed addresses from ${countries} countries` : null,
    za?.metric ? `${n(za.metric)} South African addresses` : null,
    scans ? `${scans} busy scanning ranges` : null,
  ].filter(Boolean);
  const label = `Background noise, ${city.name} edge`;
  return {
    id: `noise-${city.id}`,
    from: { name: null, lng: null, lat: null },
    target: city.buildings[0],
    outcome: "stopped",
    caption: `Background noise: ${parts.join(", ")} on public blocklists, stopped at the edge.`,
    why: "Stopped. Blocklists name addresses that scan, brute force and spam all day. An edge that uses the lists drops them. It is real traffic, but it is the steady hum of the internet, not news, so it sits here as one row.",
    source: { label: "blocklist.de and SANS ISC DShield", url: "https://www.blocklist.de" },
    pin: { lng, lat, label },
    land: { lng, lat, z: 0, label },
    severity: null,
    technique: "Scanning, brute force, web and mail abuse",
    confidence: "High: addresses on the latest public lists",
    action: "Keep the blocklists on at the edge. Nothing else to do.",
    anchor: `In the background, ${parts.join(", ")} are on the latest public blocklists. An edge that uses these lists would stop them.`,
    weight: 0.3,
    kind: "noise",
    mapped: true,
  };
}

/** The alerts list: headlines, then flaws, then one row per blocklist source (not every line). */
export function alertList(shots: Shot[], max = 14): Shot[] {
  const rank = (s: Shot) =>
    s.kind === "headline" ? 0 : s.outcome === "through" ? 1 : s.kind === "flaw" ? 2 : s.kind === "noise" ? 8 : s.kind === "home" ? 3 : 4;
  const noise = shots.filter((s) => s.kind === "noise");
  const rest = shots
    .filter((s) => s.kind !== "noise" && (s.kind !== "traffic" || /-0$/.test(s.id)))
    .map((s, i) => ({ s, i }))
    .sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i)
    .slice(0, max - noise.length)
    .map((x) => x.s);
  // The background noise row always closes the list, so a visitor can see it was counted.
  return [...rest, ...noise];
}

/** Initial great-circle bearing from the city to a point, in degrees. */
export function bearingTo(
  fromLng: number,
  fromLat: number,
  toLng: number,
  toLat: number,
): number {
  const r = Math.PI / 180;
  const y = Math.sin((toLng - fromLng) * r) * Math.cos(toLat * r);
  const x =
    Math.cos(fromLat * r) * Math.sin(toLat * r) -
    Math.sin(fromLat * r) *
      Math.cos(toLat * r) *
      Math.cos((toLng - fromLng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

/** Move a point a distance in metres along a bearing (flat earth is fine at city scale). */
/** Great-circle distance in kilometres. */
export function distanceKm(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function offset(
  lng: number,
  lat: number,
  bearing: number,
  metres: number,
): [number, number] {
  const r = Math.PI / 180;
  const dLat = (metres * Math.cos(bearing * r)) / 110_574;
  const dLng = (metres * Math.sin(bearing * r)) / (111_320 * Math.cos(lat * r));
  return [lng + dLng, lat + dLat];
}

export const SHIELD_M = 140;

/** Point on a sphere `km` from a start along a bearing. */
export function destination(
  lng: number,
  lat: number,
  bearing: number,
  km: number,
): [number, number] {
  const r = Math.PI / 180;
  const d = km / 6371;
  const b = bearing * r;
  const p1 = lat * r;
  const l1 = lng * r;
  const p2 = Math.asin(
    Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b),
  );
  const l2 =
    l1 +
    Math.atan2(
      Math.sin(b) * Math.sin(d) * Math.cos(p1),
      Math.cos(d) - Math.sin(p1) * Math.sin(p2),
    );
  return [l2 / r, p2 / r];
}

/** Polygons as lists of rings ([lng, lat] points), the first ring the outline. */
export type Land = [number, number][][][];

function inRing(lng: number, lat: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    )
      inside = !inside;
  }
  return inside;
}

export function onLand(lng: number, lat: number, land: Land): boolean {
  return land.some((poly) =>
    poly.reduce((acc, ring) => (inRing(lng, lat, ring) ? !acc : acc), false),
  );
}

/** Where a line from outside crosses into South Africa on its way to a point: walk out from the
 * point along the attackers' bearing until the land ends. Never closer than `minKm`, so a line
 * always comes in from off the screen. */
export function borderEntry(
  lng: number,
  lat: number,
  bearing: number,
  land: Land,
  minKm = 14,
  maxKm = 2600,
): [number, number] {
  let last = 0;
  let outside = 0;
  for (let km = 4; km <= maxKm; km += 4) {
    const [x, y] = destination(lng, lat, bearing, km);
    if (onLand(x, y, land)) {
      last = km;
      outside = 0;
    } else if ((outside += 4) >= 120) break;
  }
  return destination(lng, lat, bearing, Math.max(minKm, last + 2));
}

/** The 3D path of one shot. From abroad it enters South Africa where the attackers' bearing
 * crosses the border or the coast and comes down in a high arc; from inside the country it starts
 * at that place. Stopped traffic stops just short of a tower, at the edge shield. Points crowd
 * towards the end so the visible approach over the city is smooth. */
export function shotPath(
  s: Shot,
  land: Land | null = null,
  steps = 90,
): [number, number, number][] {
  const L = s.land;
  // A headline is a pin, not a line: every point sits on the spot.
  if (s.kind === "headline" || s.kind === "noise") return Array.from({ length: 2 }, () => [L.lng, L.lat, 0] as [number, number, number]);
  const known = s.from.lng != null && s.from.lat != null;
  const brg = known
    ? bearingTo(L.lng, L.lat, s.from.lng!, s.from.lat!)
    : (h32(s.id) * 360) % 360;
  const start: [number, number] =
    s.domestic && known
      ? [s.from.lng!, s.from.lat!]
      : land
        ? borderEntry(L.lng, L.lat, brg, land)
        : offset(L.lng, L.lat, brg, 9000);
  const short = s.outcome === "stopped" && L.z > 0 ? SHIELD_M : 0;
  const end = short ? offset(L.lng, L.lat, brg, short) : [L.lng, L.lat];
  const distM = Math.hypot(
    (end[0] - start[0]) * 111_320 * Math.cos(L.lat * (Math.PI / 180)),
    (end[1] - start[1]) * 110_574,
  );
  const peakM = Math.min(90_000, Math.max(2600, distM * 0.14));
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const f = distM > 20_000 ? 1 - (1 - u) ** 4 : u;
    const lng = start[0] + (end[0] - start[0]) * f;
    const lat = start[1] + (end[1] - start[1]) * f;
    const z = peakM * 4 * f * (1 - f) * (1 - f * 0.35) + L.z * f;
    pts.push([lng, lat, z]);
  }
  return pts;
}

/** A square footprint for a sector tower, `size` metres on a side. */
export function footprint(bld: Building, size = 46): [number, number][] {
  const h = size / 2;
  const c: [number, number][] = [
    offset(bld.lng, bld.lat, 45, h * Math.SQRT2),
    offset(bld.lng, bld.lat, 135, h * Math.SQRT2),
    offset(bld.lng, bld.lat, 225, h * Math.SQRT2),
    offset(bld.lng, bld.lat, 315, h * Math.SQRT2),
  ];
  return [...c, c[0]];
}

/**
 * The camera's glide route: a smooth closed loop through the city's real areas, so the view moves
 * across the whole city (Sandton, Midrand, Soweto and the rest) instead of turning on one spot.
 * The areas are ordered by their direction from the metro centre, pulled a little towards it so
 * the loop stays over built-up streets, then joined with a Catmull-Rom curve and resampled every
 * `stepM` metres so the camera can move at a constant speed.
 */
export function glideRoute(city: City, stepM = 200): [number, number][] {
  const areas = SPREAD_AREAS[city.id] ?? [city.center];
  const { centre } = metroSpan(city);
  if (areas.length < 3) {
    // Too few places to make a loop: a ring around the centre.
    return Array.from({ length: 180 }, (_, i) => offset(centre[0], centre[1], i * 2, 6000));
  }
  const angle = (p: [number, number]) => Math.atan2(p[1] - centre[1], (p[0] - centre[0]) * Math.cos((centre[1] * Math.PI) / 180));
  const pts = [...areas]
    .sort((a, b) => angle(a) - angle(b))
    .map(([lng, lat]) => [centre[0] + (lng - centre[0]) * 0.8, centre[1] + (lat - centre[1]) * 0.8] as [number, number]);
  // Catmull-Rom through the loop, finely sampled.
  const fine: [number, number][] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    for (let k = 0; k < 40; k++) {
      const t = k / 40, t2 = t * t, t3 = t2 * t;
      const c = (a: number, b: number, d: number, e: number) =>
        0.5 * (2 * b + (-a + d) * t + (2 * a - 5 * b + 4 * d - e) * t2 + (-a + 3 * b - 3 * d + e) * t3);
      fine.push([c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  // Resample at an even spacing.
  const out: [number, number][] = [fine[0]];
  let carry = 0;
  for (let i = 1; i <= fine.length; i++) {
    const a = fine[i - 1], b = fine[i % fine.length];
    const seg = distanceKm(a[0], a[1], b[0], b[1]) * 1000;
    let d = stepM - carry;
    while (d <= seg) {
      const f = d / seg;
      out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);
      d += stepM;
    }
    carry = seg - (d - stepM);
  }
  return out;
}

