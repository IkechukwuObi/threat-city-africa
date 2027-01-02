// Threat City Africa, attack refresh on Supabase (phase two).
//
// Runs every 15 minutes from pg_cron, offset from the desk refresh. It reads the open attack
// lists (blocklist.de, Emerging Threats, abuse.ch Feodo), SANS ISC DShield (at most once an hour,
// as SANS asks) and CISA KEV, places every address with DB-IP Lite in Postgres (geo_lookup),
// and rebuilds the attack side of the desk: latest.json, history.json, kev.json, the attack
// findings in events.json with their analysis, and the attack cases in soc.json. Tumelo's
// record of the attack sources is updated in sources.json.
//
// Mirrors pipeline/threatcity: feeds/blocklists.py, feeds/dshield.py, feeds/kev.py, gold.py,
// analyst.py and the evidence rules in soc.py and socops.py. Everything is computed from the
// feeds; nothing is invented.

// Country names, centres and continents: pipeline/reference/countries.csv in the repo.
const COUNTRIES_CSV = "https://raw.githubusercontent.com/IkechukwuObi/threat-city-africa/main/pipeline/reference/countries.csv";
let COUNTRIES: Record<string, [string, number, number, string]> = {};
async function loadCountries() {
  const r = await fetch(COUNTRIES_CSV, { headers: { "User-Agent": "threat-city-pipeline/0.1 (portfolio research project)" } });
  if (!r.ok) throw new Error(`countries.csv ${r.status}`);
  const out: typeof COUNTRIES = {};
  for (const line of (await r.text()).trim().split("\n").slice(1)) {
    const [iso2, name, lat, lng, continent] = line.split(",");
    out[iso2] = [name, +lat, +lng, continent];
  }
  COUNTRIES = out;
}

const UA = "threat-city-pipeline/0.1 (portfolio research project)";
import { lowRisk, RULE } from "./autonomy.ts";
import { sendTrace } from "./tracing.ts";
import { archiveClosed, cleanCases } from "./archive.ts";
import { newsIntel, type NewsItem } from "./intel.ts";
import { capNoise, finishDesk, healthCases, stampProvenance } from "./consistency.ts";
import { beatsFor, type Beat } from "./agents.ts";
import { caseScope, eventScope, SCOPE_REASON, type SaNews } from "./scope.ts";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = (() => {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (k.default) return k.default as string;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const H: Record<string, string> = KEY.startsWith("sb_")
  ? { apikey: KEY, "Content-Type": "application/json" }
  : { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };

const JOHANNESBURG = { name: "Johannesburg", lat: -26.2041, lng: 28.0473 };
const MIRROR = "https://raw.githubusercontent.com/firehol/blocklist-ipsets/master/";
const LISTS = [
  { id: "blocklist_de_ssh", url: "https://lists.blocklist.de/lists/ssh.txt", mirror: "blocklist_de_ssh.ipset", category: "SSH brute force", technique: "T1110" },
  { id: "blocklist_de_bruteforce", url: "https://lists.blocklist.de/lists/bruteforcelogin.txt", mirror: "blocklist_de_bruteforce.ipset", category: "Login brute force", technique: "T1110" },
  { id: "blocklist_de_apache", url: "https://lists.blocklist.de/lists/apache.txt", mirror: "blocklist_de_apache.ipset", category: "Web attack", technique: "T1190" },
  { id: "blocklist_de_mail", url: "https://lists.blocklist.de/lists/mail.txt", mirror: "blocklist_de_mail.ipset", category: "Mail abuse", technique: "T1110" },
  { id: "et_compromised", url: "https://rules.emergingthreats.net/blockrules/compromised-ips.txt", mirror: "et_compromised.ipset", category: "Compromised host", technique: "T1584" },
  { id: "feodo_c2", url: "https://feodotracker.abuse.ch/downloads/ipblocklist_recommended.txt", mirror: "feodo.ipset", category: "Botnet C2", technique: "T1071" },
];
const PRIORITY = LISTS.map((l) => l.category);
const TECHNIQUE: Record<string, string> = Object.fromEntries(LISTS.map((l) => [l.category, l.technique]));
const CATEGORY_SOURCE: Record<string, [string, string]> = {
  "SSH brute force": ["blocklist.de SSH list", "https://lists.blocklist.de/lists/ssh.txt"],
  "Login brute force": ["blocklist.de login list", "https://lists.blocklist.de/lists/bruteforcelogin.txt"],
  "Web attack": ["blocklist.de web attack list", "https://lists.blocklist.de/lists/apache.txt"],
  "Mail abuse": ["blocklist.de mail list", "https://lists.blocklist.de/lists/mail.txt"],
  "Compromised host": ["Emerging Threats compromised hosts", "https://rules.emergingthreats.net/blockrules/compromised-ips.txt"],
  "Botnet C2": ["abuse.ch Feodo Tracker", "https://feodotracker.abuse.ch/blocklist/"],
};
const CATEGORY_LABEL: Record<string, string> = {
  "SSH brute force": "SSH brute force", "Login brute force": "Credential brute force", "Web attack": "Web application exploitation",
  "Mail abuse": "Mail server abuse", "Compromised host": "Compromised host activity", "Botnet C2": "Botnet command servers",
};
const DSHIELD_BLOCK: [string, string] = ["SANS ISC DShield block list", "https://feeds.dshield.org/block.txt"];
const DSHIELD_PORTS = "https://isc.sans.edu/api/topports/records/20?json";
const KEV_URL = "https://raw.githubusercontent.com/cisagov/kev-data/main/known_exploited_vulnerabilities.json";
const PROVINCE_CENTRE: Record<string, [number, number]> = {
  Gauteng: [-26.27, 28.11], "Western Cape": [-33.23, 21.86], "KwaZulu-Natal": [-28.53, 30.9], "Eastern Cape": [-32.3, 26.42],
  "Free State": [-28.45, 26.8], Limpopo: [-23.4, 29.42], Mpumalanga: [-25.57, 30.53], "North West": [-26.66, 25.28], "Northern Cape": [-29.05, 21.86],
};
const ACTION: Record<string, string> = {
  "SSH brute force": "Block the listed addresses at the edge, allow key only SSH logins, and search authentication logs for any success from these sources.",
  "Login brute force": "Turn on lockout and multi factor sign in for webmail, VPN and admin portals, and hunt for successful logins from the listed addresses.",
  "Web attack": "Put virtual patches on the web application firewall, block the listed addresses, and review web logs for exploitation attempts against public apps.",
  "Mail abuse": "Rate limit SMTP authentication, confirm the mail servers are not open relays, and block the listed senders at the gateway.",
  "Compromised host": "Treat traffic from these addresses as hostile, and pass the local ones to the network owners and the national CSIRT for clean up.",
  "Botnet C2": "Block these command servers at the firewall and DNS, and investigate any internal machine that has contacted them, since it is likely infected.",
  Scanning: "Block the ranges at the perimeter, close services that do not need to face the internet, and watch for follow up exploitation from the same networks.",
  "Exploited vulnerability": "Patch before the CISA deadline, hunt for signs of compromise on the product, and isolate any instance that cannot be patched yet.",
};
const SPOKEN_ACTION: Record<string, string> = {
  "SSH brute force": "block these addresses at the edge, move SSH to keys only, and check your logs for any login that got through.",
  "Login brute force": "switch on lockout and multi factor sign in for webmail, VPN and admin portals, then hunt for logins that succeeded.",
  "Web attack": "push virtual patches to your web application firewall and review web logs for exploitation attempts.",
  "Mail abuse": "rate limit mail logins, make sure no server is an open relay, and block these senders at the gateway.",
  "Compromised host": "treat this traffic as hostile, and report local addresses to the network owners and the national CSIRT.",
  "Botnet C2": "block these command servers and check for machines that contacted them.",
  Scanning: "block these ranges at the perimeter and close anything that does not need to face the internet.",
  "Exploited vulnerability": "patch before the deadline, hunt for signs of compromise, and isolate anything you cannot patch yet.",
};
const MITRE: Record<string, [string, string]> = {
  T1190: ["Exploit Public-Facing Application", "Initial Access"], T1110: ["Brute Force", "Credential Access"],
  T1595: ["Active Scanning", "Reconnaissance"], T1584: ["Compromise Infrastructure", "Resource Development"],
  T1566: ["Phishing", "Initial Access"], T1071: ["Application Layer Protocol", "Command and Control"],
};
const SLA_H: Record<string, [number, number]> = { critical: [0.25, 1], high: [0.5, 4], medium: [4, 24] };
const TITLE: Record<string, string> = { Zanele: "Case Manager, Zanele", Kagiso: "Tier 1 Triage, Kagiso", Bongani: "Tier 2 Hunter, Bongani", Johan: "Response, Johan", Thandi: "SOC Manager, Thandi", Martin: "Human analyst, Martin", Mandla: "Verification, Mandla", Riaan: "Enrichment, Riaan" };
const STAGES = ["New", "Triaged", "Investigating", "Response recommended", "Monitoring", "Closed"];
const QUEUE: Record<string, string> = { New: "New", Triaged: "Triaged", Investigating: "Investigating", Monitoring: "Investigating", "Response recommended": "Escalated", Closed: "Closed" };
const TIER: Record<string, string> = { New: "L1", Triaged: "L1", Investigating: "L2", Monitoring: "L2", "Response recommended": "L3" };
const OWNER: Record<string, string> = { New: "Zanele", Triaged: "Kagiso", Investigating: "Bongani", "Response recommended": "Johan", Monitoring: "Zanele", Closed: "Zanele" };
const NEXT: Record<string, [string | null, string]> = {
  Triaged: ["Bongani", "Widen the hunt to related sources if it is still on the feeds next refresh."],
  Investigating: ["Johan", "Recommend a response when it is high, more than one source agrees, and the evidence stands on more than one leg."],
  "Response recommended": ["Thandi", "The SOC Manager pre-approves; a human gives the final yes on containment for critical and high cases."],
  Monitoring: ["Zanele", "Close once it is off the feeds for two refreshes; a human can also close it with a reason."],
  Closed: [null, "No further action."],
};
const HISTORY_POINTS = 2880;

type Geo = { iso2: string | null; province: string | null; town: string | null; lat: number | null; lng: number | null };
type Row = { ip: string; num: number; lists: string[]; cats: string[]; iso2: string; province: string | null; town: string | null; lat: number | null; lng: number | null };
type Any = Record<string, any>;

// ---------- helpers ----------
const fmt = (n: number) => n.toLocaleString("en-US");
// Spoken and written counts are rounded the way a presenter says them (Ike, 22 Dec: the exact count
// changes every refresh, so exact numbers went stale between refreshes and left clips unrecorded).
const about = (x: number) => {
  const v = Math.round(Number(x));
  if (!Number.isFinite(v)) return "";
  if (v < 100) return String(v);
  const step = v < 1000 ? 10 : v < 100000 ? 100 : 1000;
  const r = Math.round(v / step) * step;
  return `${r === v ? "" : "about "}${r.toLocaleString("en-US")}`;
};

const sev = (s: number) => (s >= 85 ? "critical" : s >= 70 ? "high" : "medium");
const r1 = (x: number) => Math.round(x * 10) / 10;
function ipNum(ip: string): number | null {
  const p = ip.split(".");
  if (p.length !== 4) return null;
  let n = 0;
  for (const x of p) {
    if (!/^\d{1,3}$/.test(x) || +x > 255) return null;
    n = n * 256 + +x;
  }
  return n;
}
function parseIps(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const ip = line.split(/\s+/)[0].split("/")[0];
    if (ipNum(ip) !== null) out.push(ip.split(".").map((x) => String(+x)).join("."));
  }
  return out;
}
async function get(url: string, ms = 30000): Promise<Response> {
  const r = await fetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r;
}
const why = (e: unknown) => (e instanceof Error ? (e.name === "TimeoutError" ? "timed out" : e.message.startsWith("HTTP") ? e.message : "connection failed") : "failed");
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---------- warehouse ----------
async function readFile(name: string): Promise<any> {
  const r = await fetch(`${URL_}/rest/v1/site_files?select=body&name=eq.${name}`, { headers: H });
  const rows = r.ok ? await r.json() : [];
  return rows[0]?.body ?? null;
}
async function writeFiles(files: Record<string, unknown>, at: string) {
  const rows = Object.entries(files).map(([name, body]) => ({ name, body, generated_at: at, updated_at: at }));
  const r = await fetch(`${URL_}/rest/v1/site_files?on_conflict=name`, { method: "POST", headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows) });
  if (!r.ok) throw new Error(`site_files write ${r.status} ${await r.text()}`);
}
async function decisions(): Promise<Record<string, any>> {
  const r = await fetch(`${URL_}/rest/v1/case_decisions?select=case_id,decision,note,decided_at&order=decided_at.desc&limit=200`, { headers: H });
  const out: Record<string, any> = {};
  for (const d of r.ok ? await r.json() : []) out[d.case_id] ??= { decision: d.decision, note: d.note, at: d.decided_at };
  return out;
}
async function geoLookup(nums: number[]): Promise<Geo[]> {
  const r = await fetch(`${URL_}/rest/v1/rpc/geo_lookup_json`, { method: "POST", headers: H, body: JSON.stringify({ ips: nums }) });
  if (!r.ok) throw new Error(`geo_lookup_json ${r.status} ${await r.text()}`);
  const g = await r.json();
  return nums.map((_, i) => ({ iso2: g.iso2?.[i] ?? null, province: g.province?.[i] ?? null, town: g.town?.[i] ?? null, lat: g.lat?.[i] ?? null, lng: g.lng?.[i] ?? null }));
}
// South African towns, as DB-IP places them (an ISP's location, so approximate): every town with at
// least three listed addresses, the busiest first.
function townsOf(rows: Row[]) {
  const m = new Map<string, { town: string; province: string; lat: number; lng: number; n: number }>();
  for (const r of rows) {
    if (r.iso2 !== "ZA" || !r.town || r.lat == null || r.lng == null) continue;
    const k = `${r.province}|${r.town}`;
    const t = m.get(k) ?? { town: r.town, province: r.province ?? "", lat: r.lat, lng: r.lng, n: 0 };
    t.n++; m.set(k, t);
  }
  return [...m.values()].filter((t) => t.n >= 3).sort((a, b) => b.n - a.n).slice(0, 12);
}
async function cronKeyOk(req: Request): Promise<boolean> {
  const given = req.headers.get("x-desk-key");
  if (!given) return false;
  const r = await fetch(`${URL_}/rest/v1/desk_runner?select=key&id=eq.1`, { headers: H });
  const rows = r.ok ? await r.json() : [];
  return rows[0]?.key === given;
}

// ---------- feeds ----------
async function fetchLists(status: Any[]) {
  const feeds: Any[] = [];
  const got = await Promise.all(LISTS.map(async (l) => {
    try {
      const ips = parseIps(await (await get(l.url, 25000)).text());
      if (ips.length) return { l, ips, via: "maintainer" };
    } catch { /* try the mirror */ }
    try {
      return { l, ips: parseIps(await (await get(MIRROR + l.mirror, 25000)).text()), via: "firehol mirror" };
    } catch (e) {
      return { l, ips: [] as string[], via: "failed", error: why(e) };
    }
  }));
  const byIp = new Map<string, { lists: string[]; cats: string[] }>();
  for (const g of got) {
    feeds.push({ id: g.l.id, category: g.l.category, rows: g.ips.length, via: g.via });
    for (const ip of g.ips) {
      const row = byIp.get(ip) ?? { lists: [], cats: [] };
      row.lists.push(g.l.id);
      if (!row.cats.includes(g.l.category)) row.cats.push(g.l.category);
      byIp.set(ip, row);
    }
  }
  const okN = got.filter((g) => g.ips.length).length;
  status.push({ outlet: "Open blocklists", ok: okN > 0, items: [...byIp.keys()].length, error: okN ? null : "every list failed", detail: `${okN} of ${LISTS.length} lists answered` });
  return { byIp, feeds };
}
function rowsOf(payload: unknown): Any[] {
  if (Array.isArray(payload)) return payload.filter((r) => r && typeof r === "object");
  if (payload && typeof payload === "object") for (const v of Object.values(payload)) if (Array.isArray(v) && v.length && typeof v[0] === "object") return v;
  return [];
}
async function fetchDshield(prev: Any | null, now: Date, status: Any[]) {
  const last = prev?.dshield_fetched_at ? new Date(prev.dshield_fetched_at) : null;
  if (last && (+now - +last) / 60000 < 55 && (prev?.top_ports?.length || prev?.dshield_subnets?.length)) {
    status.push({ outlet: "SANS ISC DShield", ok: true, items: (prev.top_ports?.length ?? 0) + (prev.dshield_subnets?.length ?? 0), detail: "reused, SANS asks for at most one download an hour", reused: true });
    return { topports: prev.top_ports ?? [], subnets: prev.dshield_subnets ?? [], at: prev.dshield_fetched_at };
  }
  let topports: Any[] = [], subnets: Any[] = [], err: string | null = null;
  try {
    topports = rowsOf(await (await get(DSHIELD_PORTS)).json()).filter((r) => (r.targetport ?? r.port) != null)
      .map((r) => ({ port: +(r.targetport ?? r.port), records: +(r.records ?? 0), targets: +(r.targets ?? 0), sources: +(r.sources ?? 0) }));
  } catch (e) { err = why(e); }
  try {
    for (const line of (await (await get(DSHIELD_BLOCK[1])).text()).split("\n")) {
      if (!line.trim() || line.startsWith("#") || line.toLowerCase().startsWith("start")) continue;
      const c = line.split("\t");
      if (c.length < 4 || ipNum(c[0].trim()) === null || isNaN(+c[3])) continue;
      subnets.push({ network: `${c[0].trim()}/${c[2].trim()}`, start: c[0].trim(), attacks: +c[3], name: (c[4] ?? "").trim(), country: (c[5] ?? "").trim().toUpperCase() });
    }
  } catch (e) { err = err ?? why(e); }
  const ok = topports.length > 0 || subnets.length > 0;
  status.push({ outlet: "SANS ISC DShield", ok, items: topports.length + subnets.length, error: ok ? null : err });
  if (!ok && prev) return { topports: prev.top_ports ?? [], subnets: prev.dshield_subnets ?? [], at: prev.dshield_fetched_at ?? null };
  return { topports, subnets, at: now.toISOString() };
}
async function fetchKev(status: Any[]) {
  try {
    const p = await (await get(KEV_URL, 40000)).json();
    const recs = (p.vulnerabilities ?? []).map((v: Any) => ({
      cve: v.cveID, vendor: v.vendorProject, product: v.product, title: v.vulnerabilityName, date_added: v.dateAdded,
      due_date: v.dueDate, ransomware: String(v.knownRansomwareCampaignUse ?? "").toLowerCase() === "known",
      required_action: v.requiredAction ?? null, notes: v.notes ?? "", summary: v.shortDescription ?? "", cwes: v.cwes ?? [],
    }));
    status.push({ outlet: "CISA KEV", ok: true, items: recs.length, newest: recs.map((r: Any) => r.date_added).sort().pop() });
    return { version: p.catalogVersion ?? null, recs };
  } catch (e) {
    status.push({ outlet: "CISA KEV", ok: false, error: why(e) });
    return null;
  }
}

// ---------- advisories for organisations ----------
// Each case carries advice an organisation can act on, built only from the source data: the fixed
// version from NVD's configurations, the vendor's advisory links from CISA's notes and NVD's
// references, CISA's required action and deadline; for attack lists, the list itself and the
// configuration that stops that behaviour. The consistency check rejects any vague step.
let ADV: Record<string, Any> = {};
async function nvdAdvisory(cve: string) {
  const r = await get(`https://services.nvd.nist.gov/rest/json/cves/2.0?cveId=${encodeURIComponent(cve)}`, 20000);
  const v = (await r.json()).vulnerabilities?.[0]?.cve;
  if (!v) return { fetched_at: new Date().toISOString(), fixed: [], refs: [] };
  const fixed: { product: string; before?: string; through?: string }[] = [];
  for (const conf of v.configurations ?? []) for (const node of conf.nodes ?? []) for (const m of node.cpeMatch ?? []) {
    if (!m.vulnerable) continue;
    const parts = String(m.criteria ?? "").split(":");
    const product = (parts[4] ?? "").replace(/_/g, " ");
    if (m.versionEndExcluding) fixed.push({ product, before: m.versionEndExcluding });
    else if (m.versionEndIncluding) fixed.push({ product, through: m.versionEndIncluding });
  }
  const refs = (v.references ?? []).filter((x: Any) => (x.tags ?? []).some((t: string) => ["Patch", "Vendor Advisory", "Mitigation", "Release Notes"].includes(t))).map((x: Any) => x.url).filter((u: string) => u.startsWith("https://")).slice(0, 3);
  const seen = new Set<string>();
  return { fetched_at: new Date().toISOString(), fixed: fixed.filter((f) => { const k = `${f.product}|${f.before ?? f.through}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 4), refs };
}
async function loadAdvisories(prev: Any, cves: string[], status: Any[]) {
  const out: Record<string, Any> = { ...(prev?.by_cve ?? {}) };
  const stale = cves.filter((c) => !out[c] || +new Date() - +new Date(out[c].fetched_at) > 24 * 36e5).slice(0, 4);
  let ok = 0, failed = 0;
  for (const c of stale) {
    try { out[c] = await nvdAdvisory(c); ok++; } catch { failed++; }
  }
  if (stale.length) status.push({ outlet: "NIST NVD", ok: failed === 0, items: ok, ...(failed ? { error: `${failed} lookups failed` } : {}) });
  return out;
}
const CONFIG_STEP: Record<string, string> = {
  "SSH brute force": "Set PasswordAuthentication no in sshd_config, use SSH keys, and allow port 22 only from your management addresses.",
  "Login brute force": "Lock an account after 5 failed sign-ins in 15 minutes, and require multi factor sign-in on webmail, VPN and admin portals.",
  "Web attack": "Run the OWASP Core Rule Set on your web application firewall in blocking mode for every internet-facing application.",
  "Mail abuse": "Accept SMTP AUTH only over TLS on port 587, and confirm with an external relay test that your mail servers are not open relays.",
  "Compromised host": "Report the South African addresses to the owning ISP's abuse desk and to the National Cybersecurity Hub, as totals per network.",
  "Botnet C2": "Block the Feodo Tracker list at the firewall and in DNS, and alert on any internal machine that connects to it.",
  Scanning: "Scan your own public address range from outside (for example with nmap) and close every port that does not need to face the internet; SANS ISC lists the most attacked ports at https://isc.sans.edu/data/port.html.",
};
function advisoryFor(e: Any): { name: string; steps: string[] } | null {
  if (e.kind === "exploited") {
    const product = String(e.title).replace(/ under active exploitation$/i, "");
    const kev = KEV_BY_CVE.get(e.cve) ?? {};
    const adv = ADV[e.cve] ?? { fixed: [], refs: [] };
    const steps: string[] = [];
    if (adv.fixed?.length) steps.push(`Upgrade ${product} to a fixed release: NVD lists ${[...new Set(adv.fixed.map((f: Any) => (f.before ? `versions before ${f.before}` : `versions up to ${f.through}`)))].slice(0, 4).join(", ")} as affected (${e.cve}).`);
    const links = [...new Set([...(String(kev.notes ?? "").match(/https:\/\/[^\s;]+/g) ?? []), ...(adv.refs ?? [])])].filter((u) => !u.includes("nvd.nist.gov")).slice(0, 2);
    if (links.length) steps.push(`Apply the vendor's fix or mitigation for ${e.cve} as published at ${links.join(" and ")}.`);
    if (kev.required_action) steps.push(`CISA's required action for ${e.cve}: ${String(kev.required_action).replace(/\.$/, "")}.`);
    if (e.due_date || kev.due_date) steps.push(`Finish by ${kev.due_date ?? e.due_date}, CISA's deadline for US federal agencies; treat it as the latest date.`);
    if (kev.ransomware) steps.push(`CISA links ${e.cve} to ransomware campaigns: check that backups of systems running ${product} are offline and restorable.`);
    return steps.length ? { name: `Advisory for organisations running ${product}`, steps: steps.slice(0, 4) } : null;
  }
  const cat = e.kind === "home" ? "Compromised host" : e.category;
  const [list, url] = e.kind === "network" ? [e.source_name, e.source_url] : (CATEGORY_SOURCE[cat] ?? [e.source_name, e.source_url]);
  const steps = [
    e.kind === "home"
      ? `${about(e.metric ?? 0)} South African addresses are on public blocklists this refresh${e.region ? `, most in ${e.region}` : ""}; check whether any sit in your own address range.`
      : `Block the addresses on the ${list} (${url}) at your firewall or web application firewall; it held ${about(e.metric ?? 0)} addresses from ${e.country ?? "this source"} this refresh.`,
  ];
  if (CONFIG_STEP[cat]) steps.push(CONFIG_STEP[cat]);
  if (e.kind !== "home") steps.push(`Search the last 24 hours of logs for successful connections from addresses on the ${list}.`);
  return { name: `Advisory: ${(CATEGORY_LABEL[cat] ?? cat).toLowerCase()}`, steps };
}
const KEV_BY_CVE = new Map<string, Any>();

// ---------- analyst agents (analyst.py) ----------
function robustZ(series: number[] | undefined) {
  const pts = (series ?? []).filter((v) => v > 0);
  if (pts.length < 5) return null;
  const last = pts[pts.length - 1], base = pts.slice(0, -1);
  const med = median(base), mad = median(base.map((v) => Math.abs(v - med)));
  const z = (0.6745 * (last - med)) / Math.max(mad, 0.01 * med, 1);
  const state = z >= 3.5 ? "spike" : z >= 2 ? "rising" : z <= -2 ? "falling" : "steady";
  return { value: last, median: Math.round(med), z: r1(z), state, points: base.length };
}
const SHORT: Record<string, string> = { "United States of America": "the United States", "United Kingdom": "the United Kingdom", Netherlands: "the Netherlands", "Russian Federation": "Russia" };
const nm = (c: string | null) => SHORT[c ?? ""] ?? c ?? "this source";
const pct = (a: number, b: number) => (b ? Math.round((100 * (a - b)) / b) : 0);
function triageText(e: Any, rank: number, total: number, now: Date) {
  const s = e.severity;
  if (e.kind === "exploited") {
    const age = Math.max(0, Math.round((+new Date(now.toISOString().slice(0, 10)) - +new Date(e.observed_at.slice(0, 10))) / 864e5));
    const when = age <= 0 ? "today" : age === 1 ? "yesterday" : `${age} days ago`;
    const ransom = /ransomware/i.test(e.detail) ? " and is linked to ransomware" : "";
    return `Scored ${Math.round(e.score)} (${s}): CISA confirmed exploitation in the wild, added ${when}${ransom}. Ranked ${rank} of ${total} findings.`;
  }
  if (e.kind === "network") return `Scored ${Math.round(e.score)} (${s}) on the volume of hostile connections SANS ISC sensors logged from these ranges. Ranked ${rank} of ${total} findings.`;
  if (e.kind === "home") return `Scored ${Math.round(e.score)} (${s}): it is local. Every South African address on a block list is a likely compromised host on a local network. Ranked ${rank} of ${total} findings.`;
  return `Scored ${Math.round(e.score)} (${s}) on the number of distinct malicious sources, against the largest wave this cycle. Ranked ${rank} of ${total} findings.`;
}
function anomalyText(a: Any | null, where: string) {
  if (!a) return `Baseline for ${where} is still building, so no spike call yet.`;
  const p = pct(a.value, a.median);
  const rel = Math.abs(p) < 1 ? "level with the" : `${Math.abs(p)} percent ${p >= 0 ? "above" : "below"}`;
  const words: Record<string, string> = { spike: "a statistically significant spike", rising: "rising above normal", falling: "dropping below normal", steady: "within normal range" };
  return `${where}: ${fmt(a.value)} malicious sources now against a median of ${fmt(a.median)} over the last ${a.points} refreshes, ${rel} baseline (robust z ${a.z}), ${words[a.state]}.`;
}
function analyse(events: Any[], rows: Row[], series: Record<string, number[]>, now: Date, news: NewsItem[] = []) {
  const ranked = [...events].sort((a, b) => b.score - a.score);
  const rank = new Map(ranked.map((e, i) => [e.id, i + 1]));
  for (const e of events) {
    if (e.kind === "breach") continue;
    const iso = e.iso2;
    const a = iso && e.kind !== "exploited" ? robustZ(series[iso]) : null;
    let b: Any | null = null;
    if (e.kind !== "exploited" && iso) {
      const here = rows.filter((r) => r.iso2 === iso && (!e.category || e.category === "Scanning" || e.kind === "home" || r.cats[0] === e.category));
      if (here.length) b = { sources: here.length, multi_vector: here.filter((r) => r.cats.length >= 2).length, repeat: here.filter((r) => r.lists.length >= 2).length };
    }
    const signals: Any[] = [{ agent: "Kagiso", finding: triageText(e, rank.get(e.id)!, ranked.length, now) }];
    if (e.kind !== "exploited") signals.push({ agent: "Craig", finding: anomalyText(a, e.country ?? "Worldwide") });
    if (b) {
      const parts = [`${fmt(b.sources)} source addresses`];
      if (b.multi_vector) parts.push(`${fmt(b.multi_vector)} on more than one attack list`);
      if (b.repeat) parts.push(`${fmt(b.repeat)} reported more than once`);
      let t = parts.join(", ") + ".";
      if (e.precision === "province" && e.region && e.city_share) t += ` ${Math.round(100 * e.city_share)} percent resolve to ${e.region}.`;
      signals.push({ agent: "Michelle", finding: t });
    }
    const where = e.country ?? "worldwide";
    let assessment: string;
    if (e.kind === "exploited") assessment = "Active exploitation is confirmed, so any exposed instance should be treated as at risk now.";
    else {
      const lead = a?.state === "spike" ? `Activity from ${where} has jumped well past its recent baseline`
        : a?.state === "rising" ? `Activity from ${where} is climbing above its recent baseline`
        : a?.state === "falling" ? `Activity from ${where} is easing, but remains on the queue`
        : `This is sustained activity from ${where} rather than a sudden burst`;
      assessment = lead + (b && b.sources && b.multi_vector / b.sources >= 0.05 ? ", and the overlap across attack types is typical of automated tooling" : "") + ".";
    }
    const big = (b?.sources ?? e.metric ?? 0) >= 100;
    const confidence = e.kind === "exploited" ? "high" : a && a.points >= 8 && big ? "high" : big || a ? "medium" : "low";
    const lines: string[] = [];
    const w = nm(e.country);
    if (e.kind === "exploited") lines.push("My read: this one is confirmed exploitation, not a theory, so exposure is the only question that matters.");
    else if (a) {
      const p = pct(a.value, a.median);
      if (a.state === "spike" || a.state === "rising") lines.push(`My anomaly agent has ${w} running ${Math.abs(Math.round(p))} percent above its recent baseline, which it scores as ${a.state === "spike" ? "a genuine spike" : "a rising trend"}.`);
      else if (a.state === "falling") lines.push(`My anomaly agent shows ${w} easing off its recent baseline, so this is fading, not growing.`);
      else lines.push(`My anomaly agent shows ${w} holding steady against its baseline, so this is persistent pressure, not a burst.`);
    } else lines.push("The baseline is still building, so I'm not calling this a spike yet.");
    if (b && b.sources >= 20 && b.multi_vector / b.sources >= 0.05) {
      const share = Math.round((100 * b.multi_vector) / b.sources / 10) * 10 || Math.round((100 * b.multi_vector) / b.sources);
      lines.push(`The behaviour agent found ${share >= 95 ? "nearly all" : `about ${share} percent`} of these addresses on more than one attack list, which is typical of automated tooling.`);
    }
    if (SPOKEN_ACTION[e.category]) lines.push(`My recommendation: ${SPOKEN_ACTION[e.category]}`);
    const speaker = (l: string) => { const x = l.toLowerCase(); return x.startsWith("my recommendation") ? "Johan" : x.includes("behaviour agent") ? "Michelle" : x.includes("anomaly agent") || x.includes("baseline") ? "Craig" : "Kagiso"; };
    let za: number | null = null;
    if (e.kind !== "exploited") za = new Set(rows.filter((r) => r.iso2 === "ZA" && (!e.category || ["Scanning", "Compromised host"].includes(e.category) || r.cats.includes(e.category))).map((r) => r.ip)).size;
    // Lerato's news intel, the slow lane: context and a small lift in confidence, never a trigger.
    const intel = newsIntel(e, news, now);
    if (intel.note) signals.push({ agent: "Lerato", finding: intel.note, cites: intel.matched.map((m) => ({ label: `${m.outlet}: ${m.title}`, url: m.url })) });
    e.analysis = { za_sources: za, anomaly: a, behaviour: b, signals, intel, trend: a?.state ?? null, z: a?.z ?? null, assessment, confidence, action: ACTION[e.category] ?? "Review and block the listed sources.", lines, speakers: lines.map(speaker) };
  }
}

// ---------- events (gold.py) ----------
function placed(e: Any, provinces: string[] | null): Any {
  Object.assign(e, { city: null, region: null, city_share: null, precision: e.global ? "global" : "country" });
  if (!e.global && e.iso2 === "ZA" && provinces && provinces.length) {
    const counts = new Map<string, number>();
    for (const p of provinces) if (p) counts.set(p, (counts.get(p) ?? 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && PROVINCE_CENTRE[top[0]]) {
      const [lat, lng] = PROVINCE_CENTRE[top[0]];
      Object.assign(e, { region: top[0], lat, lng, precision: "province", city_share: Math.round((1000 * top[1]) / provinces.length) / 1000 });
    }
  }
  return e;
}
function ageDown(e: Any, before: Any | undefined, now: Date) {
  let first = now;
  if (before?.first_seen) {
    const o = before.metric, n = e.metric;
    const surged = typeof o === "number" && typeof n === "number" && o > 0 && n >= 1.5 * o;
    if (!surged) first = new Date(before.first_seen);
  }
  const hours = Math.max(0, (+now - +first) / 36e5);
  const steps = Math.max(0, Math.floor((hours - 2) / 2) + (hours > 2 ? 1 : 0));
  const penalty = Math.min(35, steps * 5);
  e.first_seen = first.toISOString();
  e.hours_on_desk = r1(hours);
  if (e.kind === "exploited") return;
  if (penalty) { e.score = r1(Math.max(40, e.score - penalty)); e.severity = sev(e.score); e.aged = true; }
}
function checks(e: Any, ok: boolean, located: number) {
  // What Mandla actually checked this refresh. Attack findings: the source answered, the count was
  // recomputed from the raw list, and DB-IP placed the addresses. Exploited flaws: CISA's catalogue
  // answered, the CVE id is well formed, and CISA's date is not in the future.
  const list = e.kind === "exploited"
    ? [ok, /^CVE-\d{4}-\d{4,}$/.test(String(e.cve ?? "")), String(e.observed_at).slice(0, 10) <= new Date().toISOString().slice(0, 10)]
    : [ok, typeof e.metric === "number" && e.metric > 0, e.global || located >= 0.9];
  const passed = list.filter(Boolean).length;
  return { by: "Mandla", verdict: passed === list.length ? "pass" : "capped", passed, total: list.length, sources: [e.source_name] };
}

// ---------- cases (soc.py evidence rules, socops.py) ----------
function caseId(seq: Record<string, number>, now: Date) {
  const day = now.toISOString().slice(0, 10).replace(/-/g, "");
  seq[day] = (seq[day] ?? 0) + 1;
  return `TC-${day}-${String(seq[day]).padStart(3, "0")}`;
}
function step(c: Any, state: string, agent: string, note: string, at: string, kind = "story", evidence?: string[]) {
  c.state = state;
  c.history.push({ at, state, agent, note, ...(evidence?.length ? { evidence } : {}) });
  c.thread = c.thread ?? [];
  c.thread.push({ at, agent, title: TITLE[agent] ?? agent, kind, text: note });
}
function evidenceOf(c: Any, e: Any): string[] {
  const rank = ["low", "medium", "high", "critical"], out: string[] = [];
  if (rank.indexOf(e.severity) > rank.indexOf(c.severity) && rank.includes(c.severity)) out.push(`severity rose from ${c.severity} to ${e.severity}`);
  const s1 = Math.round(e.score ?? 0);
  if (typeof c.score === "number" && s1 - c.score >= 10) out.push(`its score rose from ${c.score} to ${s1}`);
  if (typeof c.metric === "number" && typeof e.metric === "number" && c.metric > 0 && e.metric >= 1.25 * c.metric) out.push(`the count grew from ${fmt(c.metric)} to ${fmt(e.metric)}`);
  const st = e.analysis?.anomaly?.state;
  if (st === "spike" || st === "rising") out.push(`Craig sees a ${st} against the baseline`);
  return out;
}
function legsOf(e: Any): string[] {
  const out: string[] = [], b = e.analysis?.behaviour;
  if (e.kind === "exploited") out.push("CISA lists it as exploited in the wild");
  if (b?.sources && b.multi_vector / b.sources >= 0.5) out.push("most of its addresses sit on more than one attack list");
  const st = e.analysis?.anomaly?.state;
  if (st === "spike" || st === "rising") out.push("it is a spike against the baseline");
  return out;
}
function sla(c: Any, now: Date) {
  const [tri, resp] = SLA_H[c.severity] ?? SLA_H.medium;
  const opened = +new Date(c.opened_at);
  const first = (states: string[]) => { const h = (c.history ?? []).find((x: Any) => states.includes(x.state)); return h ? +new Date(h.at) : null; };
  const triaged = first(["Triaged", "Investigating", "Response recommended", "Monitoring", "Closed"]);
  const responded = first(["Response recommended", "Monitoring", "Closed"]);
  let clock: string, due: number, met: number | null = null;
  if (triaged === null) { clock = "Time to triage"; due = opened + tri * 36e5; }
  else if (responded === null) { clock = "Time to respond"; due = opened + resp * 36e5; }
  else { clock = "Response decided"; due = opened + resp * 36e5; met = responded; }
  const left = due - +now;
  const state = met !== null ? (met <= due ? "met" : "met late") : left < 0 ? "breached" : left < 0.25 * (due - opened) ? "at risk" : "on track";
  return { clock, due: new Date(due).toISOString(), state };
}
function finish(c: Any, e: Any | undefined, now: Date) {
  const [na, ns] = NEXT[c.state] ?? [null, ""];
  c.owner = OWNER[c.state] ?? "Zanele"; c.next_agent = na; c.next_step = ns;
  c.stage = Math.max(0, STAGES.indexOf(c.state)); c.queue_state = QUEUE[c.state] ?? c.state;
  c.tier = c.state === "Closed" ? null : TIER[c.state] ?? null;
  c.sla = c.state === "Closed" ? null : sla(c, now);
  c.history = c.history.slice(-10); c.thread = (c.thread ?? []).slice(-14);
  const agents = c.history.map((h: Any) => h.agent);
  c.handoffs = agents.filter((a: string, i: number) => i && a !== agents[i - 1]).length;
  if (!e) return;
  const t = e.technique;
  if (MITRE[t]) c.mitre = { id: t, technique: MITRE[t][0], tactic: MITRE[t][1], url: `https://attack.mitre.org/techniques/${t}/` };
  const pb = advisoryFor(e);
  if (pb) c.playbook = pb;
  const an = e.analysis ?? {};
  c.trend = an.trend ?? null;
  const base = an.confidence === "high" ? 0.8 : an.confidence === "medium" ? 0.6 : 0.4;
  const conf = Math.min(0.9, Math.round((base + (an.intel?.boost ?? 0)) * 100) / 100);
  const b = an.behaviour;
  const multi = b?.sources ? Math.round((100 * b.multi_vector) / b.sources) : null;
  c.verdict = {
    call: e.kind === "exploited" ? "Exploitation confirmed by CISA" : `${CATEGORY_LABEL[e.category] ?? e.category} activity confirmed on public feeds`,
    confidence: conf,
    factors: [
      `Analyst agents rate this ${an.confidence ?? "medium"} confidence (${Math.round(base * 100)} percent)`,
      ...(multi !== null ? [`Michelle, behaviour: ${multi} percent of ${fmt(b.sources)} addresses sit on more than one attack list${multi >= 5 ? ", the pattern of automated tooling" : ""}`] : []),
      ...(an.anomaly?.state ? [`Craig, baseline: ${an.anomaly.state === "spike" ? "a spike" : an.anomaly.state === "rising" ? "rising" : an.anomaly.state === "falling" ? "easing" : "steady"} against the recent baseline`] : []),
      ...(an.intel?.note ? [`Lerato, news intel: ${an.intel.note}${an.intel.boost ? ` Adds ${Math.round(an.intel.boost * 100)} points.` : ""}`] : []),
    ],
    evidence: [{ label: e.source_name, url: e.source_url }, ...((an.intel?.matched ?? []).map((m: Any) => ({ label: `${m.outlet}: ${m.title}`, url: m.url })))],
    findings: (an.signals ?? []).map((s: Any) => ({ agent: s.agent, text: s.finding, ...(s.cites?.length ? { cites: s.cites } : {}) })),
    steps: c.history, action: c.playbook?.steps?.[0] ?? an.action,
  };
}
/**
 * The story a finding belongs to (Ike's rule: one case per story). CISA often adds several flaws in
 * one product on the same day: that is one story, so it is one case. Blocklist scanning and the
 * DShield scanning ranges for the same country are one story too. Anything else is its own story.
 */
function storyKey(e: Any): string {
  if (e.kind === "exploited") return `kev:${String(e.title ?? "").split(/\s+/)[0].toLowerCase()}:${String(e.observed_at ?? e.first_seen ?? "").slice(0, 10)}`;
  if (e.kind === "network" || (e.kind === "wave" && /scan/i.test(e.category ?? ""))) return `scan:${String(e.iso2 ?? e.id).toLowerCase()}`;
  return e.id;
}
const cveList = (es: Any[]) => [...new Set(es.map((e) => e.cve).filter(Boolean))].sort();

function updateCases(prev: Any[], seqIn: Record<string, number>, events: Any[], dec: Record<string, Any>, now: Date, saNews: SaNews[] = []) {
  const at = now.toISOString(), seq = { ...seqIn };
  const isAttack = (c: Any) => !(c.event_id ?? "").startsWith("breach-");
  const cases = prev.filter(isAttack), others = prev.filter((c) => !isAttack(c));
  const live = new Map(events.filter((e) => e.kind !== "breach").map((e) => [e.id, e]));
  // Live findings grouped by story; the highest scored one leads its story.
  const stories = new Map<string, Any[]>();
  for (const e of live.values()) stories.set(storyKey(e), [...(stories.get(storyKey(e)) ?? []), e]);
  const leadOf = (k: string) => [...(stories.get(k) ?? [])].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
  // A case's story: stored once it is known, else worked out from its finding (or its title and
  // opening day for a flaw whose finding has gone).
  const keyOf = (c: Any) => c.story ?? (live.get(c.event_id) ? storyKey(live.get(c.event_id)) : String(c.event_id ?? "").startsWith("kev-") ? storyKey({ kind: "exploited", title: c.title, observed_at: c.observed_at ?? c.opened_at }) : c.event_id);
  const tally: Record<string, number> = { opened: 0, advanced: 0, closed: 0, reopened: 0, merged: 0, auto: 0 };
  // One case per story: the earliest case wins; open copies are merged into it.
  const byStory = new Map<string, Any>();
  for (const c of [...cases].sort((a, b) => String(a.opened_at).localeCompare(String(b.opened_at)) || String(a.id).localeCompare(String(b.id)))) {
    if (c.story_of) continue;
    const k = keyOf(c);
    c.story = k;
    const had = byStory.get(k);
    if (!had) { byStory.set(k, c); continue; }
    // Prefer an open case over a closed one as the story's case.
    if (had.state === "Closed" && c.state !== "Closed") { byStory.set(k, c); continue; }
    if (c.state === "Closed") continue;
    c.close_reason = `Merged into ${had.id}, the same story`;
    step(c, "Closed", "Zanele", `Merged into ${had.id}: the same story, so its updates carry on in that case.`, at);
    c.story_of = had.id; c.updated_at = at; tally.merged++;
    had.thread = had.thread ?? [];
    had.thread.push({ at, agent: "Zanele", title: TITLE.Gcina, kind: "story", text: `Merged ${c.id} into this case: ${c.title}. Same story, so it carries on here.` });
  }
  // South Africa first (Ike, 29 Dec): an open case with no South African link leaves the public desk.
  // It is closed with the reason, and kept in the archive. Martin can still see it there.
  for (const c of cases) {
    if (c.state === "Closed") continue;
    const sc = caseScope(c, leadOf(c.story ?? keyOf(c)) ?? live.get(c.event_id), saNews);
    if (sc.ok) continue;
    c.close_reason = SCOPE_REASON;
    step(c, "Closed", "Zanele", `Closed: ${sc.why}. Threat City covers South Africa, so this one leaves the public desk.`, at);
    c.updated_at = at; tally.closed++; tally.out_of_scope = (tally.out_of_scope ?? 0) + 1;
  }
  const hhmm = new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
  for (const [k, group] of stories) {
    const e = leadOf(k);
    const scope = eventScope(e, saNews);
    // Only findings that relate to South Africa open or carry a case.
    if (!scope.ok) continue;
    let c = byStory.get(k);
    if (c && c.state === "Closed" && c.close_reason === SCOPE_REASON) c.close_reason = undefined;
    // The story came back after its case closed: it carries on in the same case. A case Martin
    // closed stays closed.
    if (c && c.state === "Closed") {
      if (String(c.close_reason ?? "").startsWith("Closed by the human analyst")) continue;
      // Standing background noise stays closed until it spikes or its severity rises.
      if (String(c.close_reason ?? "").startsWith("Standing background noise") && !["spike", "rising"].includes(e.analysis?.anomaly?.state) && ["low", "medium", "high", "critical"].indexOf(e.severity) <= ["low", "medium", "high", "critical"].indexOf(c.severity)) continue;
      c.missed = 0; c.close_reason = undefined;
      step(c, "Triaged", "Zanele", "Back on the feeds. Same story, so it carries on in this case, not a new one.", at);
      tally.reopened++;
    }
    if (!c) {
      c = { id: caseId(seq, now), event_id: e.id, story: k, title: e.title, severity: e.severity, place: e.country ?? "Global", opened_at: at, missed: 0, rules: "evidence-1", history: [], thread: [] };
      step(c, "New", "Zanele", "Case opened from a new finding.", at);
      c.thread[c.thread.length - 1].cite = { label: `Raw feed: ${e.source_name}`, url: e.source_url, at };
      step(c, "Triaged", "Kagiso", `Scored ${Math.round(e.score)}, ${e.severity}.`, at);
      if (scope.link) c.thread.push({ at, agent: "Lerato", title: "News analyst, Lerato", kind: "story", text: `Why it matters here: ${scope.link.outlet} reports "${scope.link.title}".`, cite: { label: `Report: ${scope.link.outlet}`, url: scope.link.url, at } });
      cases.push(c); byStory.set(k, c); tally.opened++;
    } else {
      c.missed = 0;
      const d = dec[c.id] && dec[c.id].at > (c.decided_at ?? "") ? dec[c.id] : null;
      if (d) c.decided_at = d.at;
      const ev = evidenceOf(c, e);
      const za = e.iso2 === "ZA" || !!e.region;
      if (c.state === "Triaged") {
        // A flaw CISA lists as exploited is confirmed by the catalogue itself, so it goes straight
        // on to investigation (the Acronis and Mitel cases sat at triage for three days, 21 Dec).
        const reasons = [...ev, ...(e.kind === "exploited" ? ["CISA confirms it is exploited in the wild"] : []), ...(za && (e.analysis?.behaviour?.repeat ?? 0) > 0 ? ["a second list confirms it and it touches South Africa"] : [])];
        if (reasons.length) { step(c, "Investigating", "Bongani", `Moved to investigating: ${reasons.join("; ")}.`, at, "story", reasons); tally.advanced++; }
        else if (d?.decision === "close") { c.close_reason = `Closed by the human analyst: ${(d.note ?? "").trim() || "no reason given"}`; step(c, "Closed", "Martin", c.close_reason + ".", at); tally.closed++; }
      } else if (c.state === "Investigating") {
        const legs = legsOf(e);
        if ((e.severity === "critical" || e.severity === "high") && legs.length) {
          step(c, "Response recommended", "Johan", `Response recommended: it is ${e.severity}, and ${legs.join("; ")}.`, at, "action", legs);
          c.approval = { needs: "human", status: "waiting", why: [`it is containment on a ${e.severity} case`], since: at };
          step(c, "Response recommended", "Thandi", `Pre-approved. A human analyst gives the final yes, because it is containment on a ${e.severity} case.`, at, "approval");
          tally.advanced++;
        } else if (d?.decision === "close") { c.close_reason = `Closed by the human analyst: ${(d.note ?? "").trim() || "no reason given"}`; step(c, "Closed", "Martin", c.close_reason + ".", at); tally.closed++; }
      } else if (c.state === "Response recommended") {
        if (!["critical", "high"].includes(c.severity) && !c.approval) {
          c.approval = { needs: "agents", status: "approved", by: "Thandi", at };
          step(c, "Monitoring", "Thandi", "Approved by the SOC Manager: no human gate applies at this severity. Watching for change.", at); tally.advanced++;
        } else if (d) {
          const note = (d.note ?? "").trim();
          c.approval = { ...(c.approval ?? {}), by: "Martin", at: d.at, note };
          if (d.decision === "approve") { c.approval.status = "approved"; step(c, "Monitoring", "Martin", `Approved by the human analyst${note ? `: ${note}` : "."} Watching for change.`, at, "approval"); tally.advanced++; }
          else if (d.decision === "send_back") { c.approval.status = "sent back"; step(c, "Investigating", "Martin", `Sent back by the human analyst${note ? `: ${note}` : "."} More evidence needed.`, at, "approval"); }
          else if (d.decision === "close") { c.close_reason = `Closed by the human analyst: ${note || "no reason given"}`; step(c, "Closed", "Martin", c.close_reason + ".", at); tally.closed++; }
        } else {
          // Gap one: a low-risk case does not wait for Martin. Logged with its reasons; he can undo it.
          const why = lowRisk(c, e);
          if (why) {
            c.approval = { ...c.approval, needs: "agents", status: "approved", by: "Thandi", at, auto: { rule: RULE, reasons: why, at } };
            step(c, "Monitoring", "Thandi", `Approved by the agents under Ike's low-risk rule: ${why.join("; ")}. Logged, and Martin can undo it from admin.`, at, "approval", why);
            tally.advanced++; tally.auto = (tally.auto ?? 0) + 1;
          }
        }
      } else if (c.state === "Monitoring" && c.approval?.auto && d?.decision === "send_back") {
        // Martin undid an agent decision: back to his queue, and the rule leaves this case alone from now on.
        const note = (d.note ?? "").trim();
        c.approval = { needs: "human", status: "waiting", why: [`Martin undid the agents' decision${note ? `: ${note}` : ""}`], since: at, undone: true };
        step(c, "Response recommended", "Martin", `Undid the agents' low-risk decision${note ? `: ${note}` : "."} Back in the human queue.`, at, "approval");
      } else if (c.state === "Monitoring" && d?.decision === "close") {
        c.close_reason = `Closed by the human analyst: ${(d.note ?? "").trim() || "no reason given"}`; step(c, "Closed", "Martin", c.close_reason + ".", at); tally.closed++;
      }
      if (c.severity !== e.severity) { c.history.push({ at, state: c.state, agent: "Kagiso", note: `Severity changed from ${c.severity} to ${e.severity}.` }); c.severity = e.severity; }
      c.thread = (c.thread ?? []).filter((t: Any) => t.kind !== "latest");
      if (c.state !== "Closed") c.thread.push({ at, agent: "Zanele", title: TITLE.Gcina, kind: "latest", text: `Latest at ${hhmm}: still on the feeds, still ${e.severity}.` });
      // Blocklist and scanning cases that sit in monitoring for a week with no spike are standing
      // background noise: they close, and come back only on a spike or a higher severity (Ike, 22 Dec:
      // five cases from 12 Dec were still open on 22 Dec).
      const noise = /^(wave|subnet|home)-/.test(String(e.id));
      if (noise && c.state === "Monitoring" && +now - +new Date(c.opened_at) > 7 * 24 * 36e5 && !["spike", "rising"].includes(e.analysis?.anomaly?.state)) {
        c.close_reason = "Standing background noise: on the lists every day for a week with no spike";
        step(c, "Closed", "Zanele", "Closed: on the lists every day for a week with no spike, so it is standing background noise. It reopens in this same case if it spikes or its severity rises.", at);
        tally.closed++;
      }
    }
    // The case follows its story's leading finding, and lists every flaw in the story.
    c.event_id = e.id;
    const cves = cveList(group);
    if (cves.length > 1) {
      const had = new Set(c.cves ?? []);
      const added = cves.filter((x) => !had.has(x));
      if (had.size && added.length) c.thread.push({ at, agent: "Zanele", title: TITLE.Gcina, kind: "story", text: `CISA added ${added.join(", ")} for the same product on the same day, so it joins this case.` });
      c.cves = cves;
    }
    c.title = cves.length > 1 ? `${e.title}, ${cves.length} flaws` : e.title;
    c.updated_at = at; c.metric = e.metric; c.score = Math.round(e.score); c.place = e.country ?? "Global";
  }
  for (const c of cases) {
    if (c.state === "Closed" || stories.has(c.story ?? keyOf(c))) continue;
    c.missed = (c.missed ?? 0) + 1;
    // Four hours off the feeds before it closes (two refreshes made cases bounce open and closed).
    if (c.missed >= 16) { c.close_reason = "Off the feeds for four hours"; step(c, "Closed", "Zanele", "Closed: off the feeds for four hours. If it comes back, it reopens in this same case.", at); c.updated_at = at; tally.closed++; }
  }
  // Closed cases stay on the desk for a day and are remembered for a week, so a returning story
  // reopens its own case. Merged copies are dropped once the archive holds them.
  const keep = cases.filter((c) => c.state !== "Closed" || (!c.story_of && +now - +new Date(c.updated_at) <= 7 * 24 * 36e5) || (c.story_of && +now - +new Date(c.updated_at) <= 36e5));
  keep.forEach((c) => finish(c, live.get(c.event_id), now));
  return { cases: [...keep, ...others], seq, tally };
}
// ---------- the run ----------
async function main(req: Request): Promise<Response> {
  if (!(await cronKeyOk(req))) return new Response("forbidden", { status: 403 });
  const now = new Date();
  const at = now.toISOString();
  const status: Any[] = [];
  const [prevLatest, prevHist, prevEvents, prevSoc, prevSources, dec, prevAdv, prevClosed] = await Promise.all([
    readFile("latest.json"), readFile("history.json"), readFile("events.json"), readFile("soc.json"), readFile("sources.json"), decisions(), readFile("advisories.json"), readFile("closed_cases.json"),
  ]);
  const newsFile = await readFile("news.json");
  const saNews: SaNews[] = ((newsFile?.items ?? []) as Any[]).filter((n) => n.sa).map((n) => ({ title: n.title, summary: n.summary, outlet: n.outlet, url: n.url }));
  const [lists, ds, kev] = await Promise.all([fetchLists(status), fetchDshield(prevLatest, now, status), fetchKev(status), loadCountries()]);
  if (!lists.byIp.size) {
    return new Response(JSON.stringify({ ok: false, at, reason: "no attack list answered", status }), { status: 502, headers: { "Content-Type": "application/json" } });
  }

  // DB-IP: one lookup for every address and every DShield range start.
  const ips = [...lists.byIp.keys()];
  const subStarts = ds.subnets.map((s: Any) => s.start as string);
  const geo = await geoLookup([...ips, ...subStarts].map((ip) => ipNum(ip)!));
  status.push({ outlet: "DB-IP Lite", ok: true, items: geo.filter((g) => g?.iso2).length });
  const rows: Row[] = ips.map((ip, i) => {
    const v = lists.byIp.get(ip)!;
    return { ip, num: ipNum(ip)!, lists: v.lists, cats: [...v.cats].sort((a, b) => PRIORITY.indexOf(a) - PRIORITY.indexOf(b)), iso2: geo[i]?.iso2 ?? "ZZ", province: geo[i]?.province ?? null, town: geo[i]?.town ?? null, lat: geo[i]?.lat ?? null, lng: geo[i]?.lng ?? null };
  });
  const subGeo = geo.slice(ips.length);

  // Countries, as gold.country_summary.
  const byC = new Map<string, { sources: number; attacks: number }>();
  for (const r of rows) {
    if (r.iso2 === "ZZ") continue;
    const c = byC.get(r.iso2) ?? { sources: 0, attacks: 0 };
    c.sources++; c.attacks += r.lists.length;
    byC.set(r.iso2, c);
  }
  const countries = [...byC.entries()].filter(([iso]) => COUNTRIES[iso]).map(([iso2, v]) => ({
    iso2, name: COUNTRIES[iso2][0], lat: COUNTRIES[iso2][1], lng: COUNTRIES[iso2][2], continent: COUNTRIES[iso2][3], sources: v.sources, attacks: v.attacks,
  })).sort((a, b) => b.sources - a.sources || b.attacks - a.attacks);
  const cIdx = new Map(countries.map((c) => [c.iso2, c]));
  const located = rows.filter((r) => r.iso2 !== "ZZ").length;
  const totalAttacks = rows.reduce((s, r) => s + r.lists.length, 0);
  const africa = countries.filter((c) => c.continent === "Africa");
  const za = cIdx.get("ZA");
  const catCount = new Map<string, number>();
  for (const r of rows) catCount.set(r.cats[0], (catCount.get(r.cats[0]) ?? 0) + 1);
  const leadByC = new Map<string, Map<string, number>>();
  for (const r of rows) { if (r.iso2 === "ZZ") continue; const m = leadByC.get(r.iso2) ?? new Map(); m.set(r.cats[0], (m.get(r.cats[0]) ?? 0) + 1); leadByC.set(r.iso2, m); }
  const leadOf = (iso: string) => [...(leadByC.get(iso) ?? new Map()).entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const listRows = lists.feeds.reduce((s: number, f: Any) => s + f.rows, 0);
  const prevLayers = prevLatest?.layers ?? { bronze: 0, silver: 0, gold: 0 };
  const latest = {
    generated_at: at, data_mode: "live", viewpoint: JOHANNESBURG, runner: "Supabase Edge Function",
    totals: {
      sources: rows.length, attacks: totalAttacks, countries: countries.length, located_pct: rows.length ? r1((100 * located) / rows.length) : 0,
      africa_sources: africa.reduce((s, c) => s + c.sources, 0), africa_attacks: africa.reduce((s, c) => s + c.attacks, 0),
      za_sources: za?.sources ?? 0, za_attacks: za?.attacks ?? 0,
    },
    countries, africa,
    arcs: countries.slice(0, 40).filter((c) => c.iso2 !== "ZA").map((c) => ({ iso2: c.iso2, category: leadOf(c.iso2), name: c.name, startLat: c.lat, startLng: c.lng, endLat: JOHANNESBURG.lat, endLng: JOHANNESBURG.lng, attacks: c.attacks, sources: c.sources })),
    categories: [...catCount.entries()].sort((a, b) => b[1] - a[1]).map(([category, sources]) => ({ category, sources, technique: TECHNIQUE[category] ?? "" })),
    top_sources: [...rows].sort((a, b) => b.lists.length - a.lists.length).slice(0, 12).map((r) => ({
      src_ip: r.ip.split(".").slice(0, 3).join(".") + ".x", src_country: r.iso2, src_country_name: COUNTRIES[r.iso2]?.[0] ?? null, count: r.lists.length,
      severity_id: Math.min(4, r.lists.length), finding_category: r.cats[0],
    })),
    top_ports: [...ds.topports].sort((a: Any, b: Any) => b.records - a.records).slice(0, 12),
    dshield_subnets: ds.subnets.slice(0, 20), dshield_fetched_at: ds.at,
    // Rows processed through each layer since the desk began (bronze raw list rows, silver one per address, gold per country).
    layers: { bronze: (prevLayers.bronze ?? 0) + listRows, silver: (prevLayers.silver ?? 0) + rows.length, gold: (prevLayers.gold ?? 0) + countries.length },
    feeds: [
      { id: "blocklists", name: "Open blocklists", url: "https://www.blocklist.de", rows: listRows, mode: "live", via: [...new Set(lists.feeds.map((f: Any) => f.via))].sort().join(", ") },
      { id: "dshield", name: "SANS ISC DShield", url: "https://isc.sans.edu", rows: ds.topports.length + ds.subnets.length, mode: "live" },
      { id: "kev", name: "CISA KEV", url: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog", rows: kev?.recs.length ?? prevLatest?.feeds?.find((f: Any) => f.id === "kev")?.rows ?? 0, version: kev?.version ?? null, mode: "live" },
      { id: "dbip", name: "DB-IP Lite", url: "https://db-ip.com", rows: null, mode: "live" },
    ],
    feed_detail: lists.feeds,
  };

  // History: one point per 15 minute slot, 30 days.
  const slotD = new Date(now); slotD.setUTCMinutes(now.getUTCMinutes() - (now.getUTCMinutes() % 15), 0, 0);
  const slot = slotD.toISOString().slice(0, 16);
  const hist = prevHist ?? { hours: [], series: {} };
  hist.hours = (hist.hours ?? []).map((h: string) => (h.length > 13 ? h : `${h}:00`));
  let idx = hist.hours.indexOf(slot);
  if (idx < 0) { hist.hours.push(slot); idx = hist.hours.length - 1; for (const s of Object.values<number[]>(hist.series)) s.push(0); }
  const point: Record<string, number> = Object.fromEntries(countries.map((c) => [c.iso2, c.sources]));
  point._total = latest.totals.sources; point._africa = latest.totals.africa_sources;
  for (const [iso, v] of Object.entries(point)) {
    const s: number[] = hist.series[iso] ?? (hist.series[iso] = new Array(hist.hours.length).fill(0));
    while (s.length < hist.hours.length) s.push(0);
    s[idx] = v;
  }
  if (hist.hours.length > HISTORY_POINTS) {
    const drop = hist.hours.length - HISTORY_POINTS;
    hist.hours = hist.hours.slice(drop);
    for (const k of Object.keys(hist.series)) hist.series[k] = hist.series[k].slice(drop);
  }
  hist.data_mode = "live";

  // KEV summary.
  let kevOut: Any | null = null;
  const vulns = kev ? [...kev.recs].sort((a: Any, b: Any) => String(b.date_added).localeCompare(String(a.date_added))) : [];
  if (kev) {
    const cutoff = new Date(+now - 30 * 864e5).toISOString().slice(0, 10);
    const recent = vulns.filter((v: Any) => v.date_added >= cutoff);
    const vend = new Map<string, number>();
    for (const v of recent) vend.set(v.vendor, (vend.get(v.vendor) ?? 0) + 1);
    kevOut = {
      catalog_version: kev.version, count: vulns.length, added_30d: recent.length, ransomware_known: vulns.filter((v: Any) => v.ransomware).length,
      top_vendors_30d: [...vend.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([vendor, n]) => ({ vendor, n })),
      latest: vulns.slice(0, 15).map((v: Any) => ({ cve: v.cve, vendor: v.vendor, product: v.product, title: v.title, date_added: v.date_added, due_date: v.due_date, ransomware: v.ransomware })),
    };
  }

  // Findings, as gold.build_events.
  const listOk = new Map(lists.feeds.map((f: Any) => [f.category, f.rows > 0]));
  const locShare = rows.length ? located / rows.length : 0;
  const events: Any[] = [];
  const waves = new Map<string, { iso2: string; cat: string; sources: number; attacks: number; provinces: string[] }>();
  for (const r of rows) {
    if (r.iso2 === "ZZ") continue;
    const k = `${r.iso2}|${r.cats[0]}`;
    const w = waves.get(k) ?? { iso2: r.iso2, cat: r.cats[0], sources: 0, attacks: 0, provinces: [] };
    w.sources++; w.attacks += r.lists.length; if (r.iso2 === "ZA" && r.province) w.provinces.push(r.province);
    waves.set(k, w);
  }
  const topWaves = [...waves.values()].sort((a, b) => b.sources - a.sources).slice(0, 10);
  const topWave = Math.max(1, ...topWaves.map((w) => w.sources));
  for (const w of topWaves) {
    const c = cIdx.get(w.iso2);
    if (!c) continue;
    const [name, url] = CATEGORY_SOURCE[w.cat] ?? ["blocklist.de", "https://www.blocklist.de"];
    const score = 50 + (38 * w.sources) / topWave;
    const lbl = CATEGORY_LABEL[w.cat] ?? w.cat;
    events.push(placed({
      id: `wave-${w.iso2}-${w.cat}`.toLowerCase().replace(/ /g, "-"), kind: "wave", score: r1(score), severity: sev(score),
      title: `${lbl}: listed addresses in ${c.name}`,
      detail: `${fmt(w.sources)} malicious IPs in ${c.name} were flagged for ${lbl.toLowerCase()} this cycle, out of ${fmt(c.sources)} observed from that country.`,
      category: w.cat, technique: TECHNIQUE[w.cat] ?? "", country: c.name, iso2: c.iso2, lat: c.lat, lng: c.lng, global: false,
      metric: w.sources, source_name: name, source_url: url, observed_at: at, evidence: "Threat feed (public blocklist)", ai_powered: false,
    }, w.iso2 === "ZA" ? w.provinces : null));
    if (w.iso2 === "ZA") Object.assign(events[events.length - 1], { towns: townsOf(rows.filter((r) => r.iso2 === "ZA" && r.cats[0] === w.cat)), town_note: "approximate, ISP location" });
  }
  const zaRows = rows.filter((r) => r.iso2 === "ZA");
  if (zaRows.length) {
    const cc = new Map<string, number>();
    for (const r of zaRows) cc.set(r.cats[0], (cc.get(r.cats[0]) ?? 0) + 1);
    const [topCat, n] = [...cc.entries()].sort((a, b) => b[1] - a[1])[0];
    const [name, url] = CATEGORY_SOURCE[topCat] ?? ["blocklist.de", "https://www.blocklist.de"];
    events.push(placed({
      id: "home-za", kind: "home", score: 78, severity: sev(78), title: "South African addresses on public blocklists",
      detail: `Leading behaviour: ${(CATEGORY_LABEL[topCat] ?? topCat).toLowerCase()} (${fmt(n)}). These are likely compromised local hosts, candidates for ISP and CSIRT remediation.`,
      category: topCat, technique: TECHNIQUE[topCat] ?? "", country: "South Africa", iso2: "ZA", lat: JOHANNESBURG.lat, lng: JOHANNESBURG.lng, global: false,
      metric: zaRows.length, source_name: name, source_url: url, observed_at: at, evidence: "Threat feed (public blocklist)", ai_powered: false,
    }, zaRows.map((r) => r.province ?? "")));
    Object.assign(events[events.length - 1], { towns: townsOf(zaRows), town_note: "approximate, ISP location" });
  }
  const grouped = new Map<string, { country: string; attacks: number; ranges: number; provinces: string[] }>();
  ds.subnets.forEach((s: Any, i: number) => {
    const iso = s.country || subGeo[i]?.iso2 || "";
    if (!cIdx.has(iso)) return;
    const g = grouped.get(iso) ?? { country: iso, attacks: 0, ranges: 0, provinces: [] as string[] };
    g.attacks += s.attacks; g.ranges++; if (subGeo[i]?.province) g.provinces.push(subGeo[i].province!);
    grouped.set(iso, g);
  });
  const subs = [...grouped.values()].sort((a, b) => b.attacks - a.attacks).slice(0, 3);
  const topSub = Math.max(1, ...subs.map((s) => s.attacks));
  for (const s of subs) {
    const c = cIdx.get(s.country)!;
    const score = 58 + (20 * s.attacks) / topSub;
    events.push(placed({
      id: `subnet-${s.country}`.toLowerCase(), kind: "network", score: r1(score), severity: sev(score),
      title: `Busiest scanning ranges on the DShield list: ${c.name}`,
      detail: `SANS ISC sensors recorded ${fmt(s.attacks)} hostile connections from ${s.ranges} of the most active address ranges on its block list, all in ${c.name}.`,
      category: "Scanning", technique: "T1595", country: c.name, iso2: c.iso2, lat: c.lat, lng: c.lng, global: false, metric: s.attacks,
      source_name: DSHIELD_BLOCK[0], source_url: DSHIELD_BLOCK[1], observed_at: at, evidence: "Sensor network (SANS ISC)", ai_powered: false,
    }, s.country === "ZA" ? s.provinces : null));
  }
  const since14 = new Date(+now - 14 * 864e5).toISOString().slice(0, 10);
  for (const v of vulns.filter((v: Any) => v.date_added >= since14).slice(0, 6)) {
    const age = Math.max(0, Math.round((+new Date(at.slice(0, 10)) - +new Date(v.date_added)) / 864e5));
    const score = (v.ransomware ? 95 : 88) - 4 * age;
    const product = String(v.product).toLowerCase().startsWith(String(v.vendor).toLowerCase()) ? v.product : `${v.vendor} ${v.product}`;
    events.push(placed({
      id: `kev-${v.cve}`.toLowerCase(), kind: "exploited", score: r1(score), severity: sev(score), title: `${product} under active exploitation`,
      detail: `${v.cve}: ${v.title}. CISA added it on ${v.date_added} and set ${v.due_date} as the remediation deadline for US federal agencies.` + (v.ransomware ? " Linked to ransomware campaigns." : ""),
      category: "Exploited vulnerability", technique: "T1190", country: null, iso2: null, lat: null, lng: null, global: true, metric: null, cve: v.cve,
      source_name: "NIST National Vulnerability Database", source_url: `https://nvd.nist.gov/vuln/detail/${v.cve}`, observed_at: `${v.date_added}T00:00:00+00:00`,
      evidence: "Government catalogue (CISA KEV)", ai_powered: false,
    }, null));
  }
  // Advisories: CISA's own fields for every flaw, and NVD's fixed versions and vendor links (cached a day).
  for (const v of kev?.recs ?? []) KEV_BY_CVE.set(v.cve, v);
  ADV = await loadAdvisories(prevAdv, events.filter((e) => e.kind === "exploited").map((e) => e.cve), status);
  const prior = new Map<string, Any>((prevEvents?.events ?? []).map((e: Any) => [e.id, e]));
  for (const e of events) {
    e.new = !prior.has(e.id);
    ageDown(e, prior.get(e.id), now);
    e.checks = checks(e, e.kind === "exploited" ? !!kev : e.kind === "network" ? ds.subnets.length > 0 : !!listOk.get(e.category), locShare);
  }
  analyse(events, rows, hist.series, now, (newsFile?.items ?? []) as NewsItem[]);
  const breaches = (prevEvents?.events ?? []).filter((e: Any) => e.kind === "breach");
  // Blocklist and scanning items stay at or under a third of the findings when news and exploited
  // flaws can fill the list (Ike's rule). The smallest waves drop out first, so their cases close
  // after the usual missed refreshes; South Africa's own listed addresses always stay.
  {
    const keep = new Set(capNoise([...events, ...breaches], events.filter((e) => e.kind === "home").map((e) => e.id)).map((e) => e.id));
    events.splice(0, events.length, ...events.filter((e) => keep.has(e.id)));
  }
  const all = [...events, ...breaches].sort((a, b) => b.score - a.score);
  const sevRank: Record<string, number> = { critical: 2, high: 1, medium: 0 };
  const fresh = (e: Any) => { const h = (+now - +new Date(e.observed_at)) / 36e5; return h <= 1 ? 2 : h <= 48 ? 1 : 0; };
  const home = (e: Any) => e.iso2 === "ZA" || e.kind === "home";
  const ranked = [...all].sort((a, b) => {
    const ka = [a.severity === "critical", home(a), sevRank[a.severity] ?? 0, a.new, fresh(a), a.score];
    const kb = [b.severity === "critical", home(b), sevRank[b.severity] ?? 0, b.new, fresh(b), b.score];
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return Number(kb[i]) - Number(ka[i]);
    return 0;
  });
  const headline: string[] = [], perKind: Record<string, number> = {};
  for (const e of ranked) {
    // South Africa first: the City view's breaking headlines are South African findings only.
    if (!eventScope(e, saNews).ok) continue;
    if ((perKind[e.kind] ?? 0) >= (e.kind === "breach" ? 3 : 2)) continue;
    perKind[e.kind] = (perKind[e.kind] ?? 0) + 1;
    headline.push(e.id);
    if (headline.length === 5) break;
  }
  const byId = new Map(all.map((e) => [e.id, e]));
  // South African breaches lead, as the desk refresh orders them.
  const zaBreach = breaches.filter((e: Any) => e.iso2 === "ZA").slice(0, 2).map((e: Any) => e.id);
  headline.sort((a, b) => (sevRank[byId.get(b)!.severity] ?? 0) - (sevRank[byId.get(a)!.severity] ?? 0) || byId.get(b)!.score - byId.get(a)!.score);
  const eventsOut = { ...(prevEvents ?? {}), generated_at: at, attack_refreshed_at: at, headline: [...zaBreach, ...headline.filter((i) => !zaBreach.includes(i))], events: all };

  // Cases.
  const s0 = prevSoc ?? { cases: [], seq: {}, approvals: [], counts: {} };
  const { cases, seq, tally } = updateCases(s0.cases ?? [], s0.seq ?? {}, events, dec, now, saNews);
  const sOrder: Record<string, number> = { critical: 0, high: 1, medium: 2 };
  cases.sort((a, b) => Number(a.state === "Closed") - Number(b.state === "Closed") || (sOrder[a.severity] ?? 3) - (sOrder[b.severity] ?? 3) || String(a.opened_at).localeCompare(String(b.opened_at)));
  const approvals = cases.filter((c) => c.approval && c.state !== "Closed" && c.approval.needs === "human").map((c) => ({
    case: c.id, title: c.title, severity: c.severity, agent: "Johan", action: c.playbook?.steps?.[0] ?? "", pre_approved_by: "Thandi", needs: "human",
    why_human: c.approval.why, decision: c.approval.status, decided_by: c.approval.by ?? null, decided_at: c.approval.at ?? null, decision_note: c.approval.note ?? null,
    status: c.approval.status === "waiting" ? "Pre-approved by the SOC Manager, waiting for the human analyst" : c.approval.status === "approved" ? "Approved by Martin" : "Sent back by the human analyst for more evidence",
    since: c.approval.since,
  }));
  // Every decision the agents took alone under the low-risk rule, for admin to review and undo.
  const autoDecided = cases.filter((c) => c.state !== "Closed" && c.approval?.auto).map((c) => ({
    case: c.id, title: c.title, severity: c.severity, action: c.playbook?.steps?.[0] ?? "", rule: c.approval.auto.rule, reasons: c.approval.auto.reasons, at: c.approval.auto.at,
  }));
  cleanCases(cases);
  const open = cases.filter((c) => c.state !== "Closed");
  const socOut = {
    ...s0, cases: cases.slice(0, 80), seq, approvals, auto_decided: autoDecided, generated_at: at, attack_refreshed_at: at, data_mode: "live",
    counts: { ...(s0.counts ?? {}), open: open.filter((c) => c.lane !== "fraud").length, opened: tally.opened, advanced: tally.advanced, closed: tally.closed },
  };
  // Every agent line (SOC Lead, handover, case briefs, Mandla's tally) is written from the cases and
  // findings, then read back against them. A line that still disagrees is held back.
  // Confidence, first seen and last confirmed, and the correction history, on every case (2 Jan).
  stampProvenance(cases, at, (c: any) => !String(c.event_id ?? "").startsWith("breach-"));
  const consistency = finishDesk(socOut, eventsOut, latest, { "Attack data": at, "Cases and news": s0.desk_refreshed_at ?? null }, now);

  // Tumelo: the attack sources' health.
  let srcOut: Any | null = null;
  if (prevSources?.groups?.length) {
    const st = prevSources.state?.sources ?? {};
    for (const f of status) {
      const s = st[f.outlet] ?? { history: "", consecutive_failures: 0, expect_hours: f.outlet === "CISA KEV" ? 96 : f.outlet === "DB-IP Lite" ? 1080 : 2 };
      s.history = ((s.history ?? "") + (f.ok ? "1" : "0")).slice(-96);
      s.count = f.items ?? null; s.last_attempt = at;
      if (f.ok) {
        if (f.outlet === "CISA KEV" && f.newest) s.last_change = `${f.newest}T00:00:00+00:00`;
        else if (!f.reused) s.last_change = at;
        s.consecutive_failures = 0; s.last_ok = at; s.last_error = null;
      } else { s.consecutive_failures = (s.consecutive_failures ?? 0) + 1; s.last_fail = at; s.last_error = f.error; }
      s.status = s.consecutive_failures >= 3 ? "failing" : s.consecutive_failures > 0 ? "degraded" : s.last_change && (+now - +new Date(s.last_change)) / 36e5 > (s.expect_hours ?? 72) ? "quiet" : "healthy";
      st[f.outlet] = s;
    }
    const say: Record<string, string> = { healthy: "answering", quiet: "answering, nothing new for longer than usual", degraded: "missed the last refresh", failing: "failing" };
    const groups = prevSources.groups.map((g: Any) => ({ ...g, items: g.items.map((i: Any) => {
      const s = st[i.name];
      if (!s || i.status === "planned" || !status.some((f) => f.outlet === i.name)) return i;
      return { ...i, status: s.status, say: say[s.status] ?? s.status, count: s.count, last_ok: s.last_ok, last_new: s.last_change, fails: s.consecutive_failures, error: s.last_error, history: (s.history ?? "").slice(-12) };
    }) }));
    // Health cases: an attack source failing, and the paused case closing once attack data is fresh.
    const cs: Any[] = prevSources.cases ?? [];
    const hcSeq: Record<string, number> = { ...(prevSources.seq ?? {}) };
    for (const c of cs) { const m = /^HC-(\d{8})-(\d{3})$/.exec(c.id ?? ""); if (m) hcSeq[m[1]] = Math.max(hcSeq[m[1]] ?? 0, +m[2]); }
    const close = (c: Any, reason: string) => { c.state = "Closed"; c.close_reason = reason; c.updated_at = at; c.history = [...(c.history ?? []), { at, agent: "Tumelo", state: "Closed", note: `Closed: ${reason}.` }]; };
    for (const c of cs) {
      if (c.state !== "Open") continue;
      if (c.key === "attack:paused") close(c, `the attack feeds refreshed again at ${at.slice(11, 16)} UTC on Supabase`);
      const name = (c.key ?? "").replace(/^source:/, "");
      if (st[name] && status.some((f) => f.outlet === name) && st[name].status === "healthy") close(c, `${name} answered again at ${at.slice(11, 16)} UTC with fresh data`);
    }
    for (const f of status) {
      const s = st[f.outlet];
      if (s?.status === "failing" && !cs.some((c) => c.state === "Open" && c.key === `source:${f.outlet}`)) {
        const d = at.slice(0, 10).replace(/-/g, ""); hcSeq[d] = (hcSeq[d] ?? 0) + 1;
        cs.unshift({ id: `HC-${d}-${String(hcSeq[d]).padStart(3, "0")}`, key: `source:${f.outlet}`, title: `${f.outlet} feed failing`, severity: "medium", state: "Open", opened_at: at, updated_at: at, owner: "Tumelo", history: [{ at, agent: "Tumelo", state: "Open", note: `Opened: no answer on ${s.consecutive_failures} refreshes in a row (${s.last_error ?? "no answer"}). The desk carries on without it.` }] });
      }
    }
    const counts: Record<string, number> = {};
    for (const s of Object.values<Any>(st)) counts[s.status] = (counts[s.status] ?? 0) + 1;
    const bad = Object.entries<Any>(st).filter(([, s]) => ["failing", "degraded"].includes(s.status)).map(([n]) => n).sort();
    const openHc = cs.filter((c) => c.state === "Open");
    srcOut = {
      ...prevSources, groups, counts, seq: hcSeq, attack_refreshed_at: at, state: { ...(prevSources.state ?? {}), sources: st },
      cases: [...openHc, ...cs.filter((c) => c.state !== "Open" && +now - +new Date(c.updated_at) <= 48 * 36e5).slice(0, 10)],
      agent: { ...(prevSources.agent ?? {}), action: `Checked ${Object.keys(st).length} sources: ${counts.healthy ?? 0} healthy, ${counts.quiet ?? 0} quiet, ${bad.length} failing${bad.length ? ` (${bad.join(", ")})` : ""}; ${openHc.length} health case${openHc.length === 1 ? "" : "s"} open.` },
    };
  }

  const files: Record<string, unknown> = { "latest.json": latest, "history.json": hist, "events.json": eventsOut, "soc.json": socOut, "advisories.json": { generated_at: at, source: "NIST NVD and CISA KEV", by_cve: ADV } };
  // Every closed case is kept for good in the archive, before the desk drops it after 24 hours.
  files["closed_cases.json"] = archiveClosed(prevClosed, cases, at);
  if (kevOut) files["kev.json"] = kevOut;
  if (srcOut) files["sources.json"] = healthCases(srcOut, consistency, now);
  await writeFiles(files, at);
  // Each agent's heartbeat for the supervisor: what it handled on this run.
  const openNow = cases.filter((c) => c.state !== "Closed" && !(c.event_id ?? "").startsWith("breach-"));
  const homeEv = events.find((e) => e.id === "home-za");
  const beats = beatsFor("attack-refresh", at, new Date().toISOString(), {
    Sipho: { items: listRows + (kev?.recs.length ?? 0), errors: status.filter((f) => !f.ok && f.outlet !== "DB-IP Lite").length, note: lists.feeds.length + " lists, KEV " + (kev ? "answered" : "missing") },
    Pieter: { items: rows.length, note: `${fmt(listRows)} raw rows into ${fmt(rows.length)} address records` },
    Riaan: { items: located, note: `${latest.totals.located_pct} percent located` },
    Craig: { items: events.filter((e) => e.analysis?.anomaly).length },
    Michelle: { items: events.filter((e) => e.analysis?.behaviour).length },
    Kagiso: { items: events.length },
    Bongani: { items: zaRows.length, note: `${homeEv?.towns?.length ?? 0} towns with 3 or more addresses` },
    Johan: { items: openNow.filter((c) => c.playbook).length },
    Zanele: { items: openNow.length, note: `${tally.opened} opened, ${tally.advanced} moved, ${tally.closed} closed` },
    Mandla: { items: socOut.false_positives?.this_refresh?.checks ?? 0 },
    Thandi: { items: cases.filter((c) => (c.thread ?? []).some((t: Any) => t.kind === "brief")).length + (socOut.lead ? 1 : 0) },
    Sarah: { items: consistency.total, errors: consistency.total - consistency.passed, note: consistency.checks.filter((c) => !c.ok).map((c) => c.detail).join(" ").slice(0, 300) || undefined },
    Tumelo: { items: srcOut ? Object.keys(srcOut.state?.sources ?? {}).length : 0 },
  });
  await writeBeats(beats);
  // Langfuse: the same run as a trace, with Mandla's pass rate and the consistency check as scores.
  const bz = socOut.false_positives?.this_refresh ?? {};
  const trace = await sendTrace((k) => Deno.env.get(k), "attack-refresh", at, new Date().toISOString(), beats, [
    ...(bz.checks ? [{ name: "buza_pass_rate", value: (bz.passed ?? 0) / bz.checks, agent: "Mandla", comment: `${bz.passed} of ${bz.checks} checks passed` }] : []),
    { name: "consistency", value: consistency.total ? consistency.passed / consistency.total : 1, agent: "Sarah", comment: `${consistency.passed} of ${consistency.total}` },
    { name: "located_share", value: rows.length ? located / rows.length : 0, agent: "Riaan" },
  ]);
  return new Response(JSON.stringify({ ok: true, at, langfuse: trace, addresses: rows.length, located_pct: latest.totals.located_pct, countries: countries.length, za: latest.totals.za_sources, events: events.length, ...tally, consistency: `${consistency.passed} of ${consistency.total}`, failed: consistency.checks.filter((c) => !c.ok).map((c) => c.detail), status }), { headers: { "Content-Type": "application/json" } });
}

// The supervisor's heartbeats: one row per agent per run, and a row for the refresh itself when it fails.
async function writeBeats(beats: Beat[]) {
  const r = await fetch(`${URL_}/rest/v1/agent_runs`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify(beats) });
  if (!r.ok) console.error(`agent_runs write ${r.status} ${await r.text()}`);
}
Deno.serve(async (req) => {
  const started = new Date().toISOString();
  try {
    const res = await main(req);
    if (res.status >= 500) await writeBeats([{ agent: "attack-refresh", refresh: "attack-refresh", started_at: started, finished_at: new Date().toISOString(), items: 0, errors: 1, note: (await res.clone().text()).slice(0, 300) }]);
    return res;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeBeats([{ agent: "attack-refresh", refresh: "attack-refresh", started_at: started, finished_at: new Date().toISOString(), items: 0, errors: 1, note: msg.slice(0, 300) }]);
    return new Response(JSON.stringify({ ok: false, error: msg }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
});
