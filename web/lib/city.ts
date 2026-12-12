/**
 * The city screen: tonight's real feed played against a made-up city. The cities, terrain and
 * buildings around the targets are real open data; the bank, hospital and municipality are made up,
 * and so is the software each one runs. What stops an attack and what gets through follows one
 * plain rule, shown on screen:
 *
 * - Traffic from a listed address (scans, brute force, web and mail attacks in the feeds) hits the
 *   shield and stops, because every address in the feed is on a blocklist the city uses.
 * - A flaw that attackers are exploiting right now (the CISA catalogue) gets through when a
 *   building runs that product unpatched. Nothing else gets through.
 */
import type { Arc, ThreatEvent } from './types';

export type Kind = 'bank' | 'hospital' | 'municipality';

export type Building = {
  id: string;
  kind: Kind;
  name: string;
  lng: number;
  lat: number;
  height: number;
  /** Made-up software inventory, matched against the exploited-flaw catalogue. */
  runs: { label: string; match: RegExp }[];
};

export type City = {
  id: string;
  name: string;
  center: [number, number];
  zoom: number;
  bearing: number;
  buildings: Building[];
};

const STACK: Record<Kind, { label: string; match: RegExp }[]> = {
  bank: [
    { label: 'Palo Alto firewalls', match: /pan-os|palo alto/i },
    { label: 'F5 BIG-IP gateways', match: /big-ip/i },
    { label: 'Citrix NetScaler', match: /netscaler|citrix/i },
  ],
  hospital: [
    { label: 'Fortinet firewalls', match: /forti/i },
    { label: 'Linux servers', match: /linux kernel|^kernel$/i },
    { label: 'Ivanti VPN', match: /ivanti|connect secure/i },
  ],
  municipality: [
    { label: 'Exchange mail servers', match: /exchange server/i },
    { label: 'Cisco mail gateway', match: /secure email|email gateway/i },
    { label: 'TeamCity build server', match: /teamcity/i },
  ],
};

const b = (id: string, kind: Kind, name: string, lat: number, lng: number, height: number): Building => ({
  id,
  kind,
  name,
  lat,
  lng,
  height,
  runs: STACK[kind],
});

/** Building names are invented for this project and stand for no real organisation. */
export const CITIES: City[] = [
  {
    id: 'jhb',
    name: 'Johannesburg',
    center: [28.0458, -26.2036],
    zoom: 15.1,
    bearing: -20,
    buildings: [
      b('jhb-bank', 'bank', 'Highveld Ledger Bank', -26.2051, 28.0418, 150),
      b('jhb-hosp', 'hospital', 'Jacaranda Ward Hospital', -26.1992, 28.0482, 70),
      b('jhb-muni', 'municipality', 'Egoli Civic Centre', -26.2072, 28.0497, 60),
    ],
  },
  {
    id: 'cpt',
    name: 'Cape Town',
    center: [18.4232, -33.9188],
    zoom: 14.9,
    bearing: 200,
    buildings: [
      b('cpt-bank', 'bank', 'Tidewater Mutual Bank', -33.9183, 18.4262, 130),
      b('cpt-hosp', 'hospital', 'Lionshead Care Hospital', -33.9246, 18.4188, 60),
      b('cpt-muni', 'municipality', 'Foreshore Civic Hall', -33.9214, 18.4306, 55),
    ],
  },
  {
    id: 'dbn',
    name: 'Durban',
    center: [31.0226, -29.8592],
    zoom: 15.0,
    bearing: 70,
    buildings: [
      b('dbn-bank', 'bank', 'Indigo Coast Bank', -29.8574, 31.0242, 120),
      b('dbn-hosp', 'hospital', 'Palmgrove Hospital', -29.8622, 31.0172, 60),
      b('dbn-muni', 'municipality', 'Harbour Civic Centre', -29.8597, 31.0293, 55),
    ],
  },
];

export type Shot = {
  id: string;
  /** Where the line starts: the attackers' country when the feed knows it. */
  from: { name: string | null; lng: number | null; lat: number | null };
  target: Building;
  outcome: 'stopped' | 'through';
  caption: string;
  /** Why, in one short plain sentence. */
  why: string;
  source: { label: string; url: string } | null;
};

const TARGET_OF: Record<string, Kind> = {
  'Web attack': 'bank',
  'Mail abuse': 'municipality',
  'SSH brute force': 'hospital',
  Scanning: 'hospital',
  Phishing: 'bank',
  Malware: 'municipality',
};

const PLAIN: Record<string, string> = {
  'Web attack': 'Web attacks',
  'Mail abuse': 'Spam and mail attacks',
  'SSH brute force': 'Password guessing',
  Scanning: 'Scans looking for open doors',
  Phishing: 'Phishing',
  Malware: 'Malware traffic',
};

const n = (x: number) => x.toLocaleString('en-ZA');

/** A short, fixed order of shots for one city, built from the latest refresh. */
export function shotsFor(city: City, arcs: Arc[], events: ThreatEvent[]): Shot[] {
  const byKind = (k: Kind) => city.buildings.find((x) => x.kind === k) ?? city.buildings[0];
  const traffic: Shot[] = [...arcs]
    .filter((a) => a.iso2 !== 'ZA')
    .sort((x, y) => y.attacks - x.attacks)
    .slice(0, 6)
    .map((a, i) => {
      const cat = a.category ?? 'Scanning';
      const target = byKind(TARGET_OF[cat] ?? (['bank', 'hospital', 'municipality'] as Kind[])[i % 3]);
      return {
        id: `t-${city.id}-${a.iso2}`,
        from: { name: a.name, lng: a.startLng, lat: a.startLat },
        target,
        outcome: 'stopped',
        caption: `${PLAIN[cat] ?? cat} from ${a.name} hit ${target.name}.`,
        why: `Stopped. Every one of the ${n(a.attacks)} attacks from ${a.name} in tonight's feed comes from an address on a blocklist.`,
        source: null,
      };
    });
  const flaws = events.filter((e) => e.kind === 'exploited').slice(0, 6);
  const exploited: Shot[] = flaws.map((e, i) => {
    const product = e.title.replace(/ under active exploitation$/i, '');
    const hit = city.buildings
      .map((bld) => ({ bld, run: bld.runs.find((r) => r.match.test(product)) }))
      .find((x) => x.run);
    const target = hit?.bld ?? city.buildings[i % city.buildings.length];
    const url = e.source_url?.startsWith('https://') ? e.source_url : null;
    return {
      id: `x-${city.id}-${e.id}`,
      from: { name: null, lng: null, lat: null },
      target,
      outcome: hit ? 'through' : 'stopped',
      caption: `Attackers are using a new flaw in ${product}.`,
      why: hit
        ? `Got through. ${target.name} runs ${hit.run!.label} and has not patched yet, so this needs a person now.`
        : `Stopped. Nobody in this city runs ${product}, so the attack finds nothing to break.`,
      source: url ? { label: e.source_name || 'CISA', url } : null,
    };
  });
  // Interleave so a got-through moment never sits at the very end of a long list.
  const out: Shot[] = [];
  for (let i = 0; i < Math.max(traffic.length, exploited.length); i++) {
    if (traffic[i]) out.push(traffic[i]);
    if (exploited[i]) out.push(exploited[i]);
  }
  return out;
}

/** Initial great-circle bearing from the city to a point, in degrees. */
export function bearingTo(fromLng: number, fromLat: number, toLng: number, toLat: number): number {
  const r = Math.PI / 180;
  const y = Math.sin((toLng - fromLng) * r) * Math.cos(toLat * r);
  const x = Math.cos(fromLat * r) * Math.sin(toLat * r) - Math.sin(fromLat * r) * Math.cos(toLat * r) * Math.cos((toLng - fromLng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}

/** Move a point a distance in metres along a bearing (flat earth is fine at city scale). */
export function offset(lng: number, lat: number, bearing: number, metres: number): [number, number] {
  const r = Math.PI / 180;
  const dLat = (metres * Math.cos(bearing * r)) / 110_574;
  const dLng = (metres * Math.sin(bearing * r)) / (111_320 * Math.cos(lat * r));
  return [lng + dLng, lat + dLat];
}

export const SHIELD_M = 140;

/** The 3D path of one shot: from the horizon in the attackers' direction to the shield or the building. */
export function shotPath(s: Shot, steps = 64): [number, number, number][] {
  const t = s.target;
  const brg = s.from.lng != null && s.from.lat != null ? bearingTo(t.lng, t.lat, s.from.lng, s.from.lat) : (t.lng * 37) % 360;
  const start = offset(t.lng, t.lat, brg, 2600);
  const end = s.outcome === 'stopped' ? offset(t.lng, t.lat, brg, SHIELD_M) : [t.lng, t.lat];
  const endZ = s.outcome === 'stopped' ? t.height * 0.8 : t.height * 0.7;
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const lng = start[0] + (end[0] - start[0]) * f;
    const lat = start[1] + (end[1] - start[1]) * f;
    const z = 900 * 4 * f * (1 - f) * (1 - f * 0.4) + endZ * f;
    pts.push([lng, lat, z]);
  }
  return pts;
}

/** A square footprint for a made-up tower, `size` metres on a side. */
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
