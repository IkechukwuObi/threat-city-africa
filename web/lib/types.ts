export type Country = {
  iso2: string;
  name: string;
  lat: number;
  lng: number;
  continent: string;
  sources: number;
  attacks: number;
};

export type Arc = {
  iso2: string;
  name: string;
  startLat: number;
  startLng: number;
  endLat: number;
  endLng: number;
  attacks: number;
  sources: number;
  /** Leading behaviour from this country (pipeline finding category). */
  category?: string;
};

export type Latest = {
  generated_at: string;
  data_mode: 'live' | 'sample';
  viewpoint: { name: string; lat: number; lng: number };
  totals: {
    sources: number;
    attacks: number;
    countries: number;
    located_pct: number;
    africa_sources: number;
    africa_attacks: number;
    za_sources: number;
    za_attacks: number;
  };
  countries: Country[];
  africa: Country[];
  arcs: Arc[];
  categories: { category: string; sources: number; technique: string }[];
  dshield_subnets: { network: string; attacks: number; name: string; country: string }[];
  top_sources: { src_ip: string; src_country: string; src_country_name: string; count: number; severity_id: number }[];
  top_ports: { port: number; records: number; sources: number }[];
  layers: { bronze: number; silver: number; gold: number };
  feeds: { id: string; name: string; url: string; rows: number | null; mode?: string; version?: string; via?: string }[];
};

export type Kev = {
  catalog_version: string | null;
  count: number;
  added_30d: number;
  ransomware_known: number;
  top_vendors_30d: { vendor: string; n: number }[];
  latest: {
    cve: string;
    vendor: string;
    product: string;
    title: string;
    date_added: string;
    due_date: string;
    ransomware: boolean;
  }[];
};

export type History = { hours: string[]; series: Record<string, number[]>; data_mode: string };

export type Severity = 'critical' | 'high' | 'medium';

export type ThreatEvent = {
  id: string;
  kind: 'wave' | 'home' | 'network' | 'exploited';
  score: number;
  severity: Severity;
  title: string;
  detail: string;
  category: string;
  technique: string;
  country: string | null;
  iso2: string | null;
  lat: number | null;
  lng: number | null;
  global: boolean;
  metric: number | null;
  cve?: string;
  /** Most common city behind the event's IPs, when they resolve. */
  city?: string | null;
  region?: string | null;
  /** Share of the event's IPs (or address ranges) in that city, 0 to 1. */
  city_share?: number | null;
  precision?: 'city' | 'country' | 'global';
  source_name: string;
  source_url: string;
  observed_at: string;
  /** Not in the previous published run. */
  new?: boolean;
};

export type Events = { generated_at: string; headline: string[]; events: ThreatEvent[] };
