/**
 * Running incidents: big South African cyber stories that stay pinned as live cases until they
 * close. Lerato checks every refresh's news for new reports on each open incident and adds them as
 * updates, with the outlet and link. A new one opens when two or more outlets report an attack on the
 * same South African organisation within three days. An incident closes after 14 days with no new
 * report, and says so. News alone never opens an attack case or wakes anyone.
 * Shared with the desk refresh on Supabase (scripts/sync_shared.sh copies it).
 */
export type IncidentUpdate = { at: string; outlet: string; title: string; url: string };
export type Incident = {
  id: string;
  title: string;
  org: string;
  severity: "critical" | "high";
  state: "Open" | "Closed";
  opened_at: string;
  last_update_at: string;
  summary: string;
  /** Each group must match a report's headline or summary for it to count as an update. */
  match: string[];
  updates: IncidentUpdate[];
  closed_at?: string;
  close_reason?: string;
};
export type NewsItem = { title: string; summary?: string; outlet: string; url: string; published: string; sa?: boolean; sa_confidence?: string };

export const CLOSE_DAYS = 14;
const ATTACK = /cyber ?-?attack|ransomware|malware|data breach|breached|hacked|hackers|data leak|extortion|ddos|compromis|cyber incident|cyber threat/i;
// Capitalised words that name places, outlets or generic things rather than an organisation.
const NOT_ORG = new Set(["South", "Africa", "African", "Africans", "SA", "The", "A", "An", "Cyber", "Data", "Hackers", "Hacker", "Ransomware", "Malware", "Breach", "Attack", "Cyberattack", "New", "How", "Why", "What", "After", "Police", "Government", "Johannesburg", "Gauteng", "Durban", "Cape", "Town", "Pretoria", "December", "November", "January", "Major", "Massive", "Huge", "Big", "Another", "Second", "Critical", "State", "Owned", "Company", "Firm", "Group", "Bank", "Banks", "Department", "Minister", "Says", "Report", "Update", "Exclusive", "Breaking", "Live", "Week", "Day"]);

// A headline about risk, a statistic or a roundup is not an attack (1 Jan: "Rand Water says cyber attacks
// are a bigger risk than non-payment" opened two running incidents, one called "Water" and one "Rand").
export const RISK_TALK = /\b(?:(?:bigger|biggest|greatest|growing|top|main|major) (?:risk|threat)s?|more scared of|scared of hackers|fears? hackers|risk than|every \d+ (?:seconds|minutes|hours)|unread|predictions?|linked to \d+\s?%|survey|study finds|report finds)\b/i;
// One word on its own that is an ordinary noun, not a name ("Water" from "Rand Water").
const GENERIC = new Set(["Water", "Power", "City", "Health", "Energy", "Fire", "Home", "Affairs", "Online", "Digital", "Tech", "Mobile", "Network", "Internet", "Money", "Customers", "Users"]);

/** Names in a headline: a run of capitalised words is one name, so "Rand Water" stays whole. */
function orgsIn(title: string): string[] {
  const words = title.replace(/[’']s\b/g, "").match(/[A-Za-z0-9&.-]+/g) ?? [];
  const runs: string[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length && !(run.length === 1 && GENERIC.has(run[0])) && run.join(" ").length >= 3) runs.push(run.join(" "));
    run = [];
  };
  for (const w of words) {
    if (/^[A-Z][A-Za-z0-9&.-]+$/.test(w) && !NOT_ORG.has(w)) run.push(w);
    else flush();
  }
  flush();
  return [...new Set(runs)];
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const day = (iso: string) => iso.slice(0, 10).replace(/-/g, "");

export function trackIncidents(prev: Incident[], items: NewsItem[], now: Date) {
  const at = now.toISOString();
  // An open incident whose every report is risk talk was never an attack: it leaves the list.
  const incidents: Incident[] = prev
    .filter((i) => !(i.state === "Open" && i.updates.length > 0 && i.updates.every((u) => RISK_TALK.test(u.title))))
    .map((i) => ({ ...i, updates: [...i.updates] }));
  let added = 0, opened = 0, closed = 0;
  const dropped = prev.length - incidents.length;
  const sorted = [...items].sort((a, b) => a.published.localeCompare(b.published));
  // New reports on each open incident.
  for (const inc of incidents.filter((i) => i.state === "Open")) {
    const groups = inc.match.map((m) => new RegExp(m, "i"));
    for (const it of sorted) {
      const blob = `${it.title} ${it.summary ?? ""}`;
      if (!groups.every((g) => g.test(blob))) continue;
      if (inc.updates.some((u) => u.url === it.url || u.title.toLowerCase() === it.title.toLowerCase())) continue;
      inc.updates.push({ at: it.published, outlet: it.outlet, title: it.title, url: it.url });
      if (it.published > inc.last_update_at) inc.last_update_at = it.published;
      added++;
    }
    inc.updates.sort((a, b) => b.at.localeCompare(a.at));
  }
  // A new incident: two or more outlets on an attack against the same South African organisation within three days.
  const recent = sorted.filter((it) => it.sa && (it.sa_confidence === "certain" || it.sa_confidence === "high") && ATTACK.test(`${it.title} ${it.summary ?? ""}`) && !RISK_TALK.test(it.title) && +now - +new Date(it.published) <= 3 * 864e5);
  const byOrg = new Map<string, NewsItem[]>();
  for (const it of recent) for (const o of orgsIn(it.title)) byOrg.set(o, [...(byOrg.get(o) ?? []), it]);
  const seq = Math.max(0, ...incidents.filter((i) => i.id.startsWith(`RI-${day(at)}`)).map((i) => +i.id.slice(-3)));
  let n = seq;
  for (const [org, its] of byOrg) {
    const outlets = new Set(its.map((i) => i.outlet));
    if (outlets.size < 2) continue;
    if (incidents.some((i) => i.state === "Open" && new RegExp(`\\b${esc(org)}\\b`, "i").test(i.org))) continue;
    n++;
    const first = its[0];
    incidents.unshift({
      id: `RI-${day(at)}-${String(n).padStart(3, "0")}`, title: `${org} cyber incident`, org, severity: "high", state: "Open",
      opened_at: first.published, last_update_at: its[its.length - 1].published,
      summary: `${outlets.size} outlets report an attack on ${org}: ${first.title}`,
      match: [`\\b${esc(org)}\\b`, ATTACK.source],
      updates: its.map((i) => ({ at: i.published, outlet: i.outlet, title: i.title, url: i.url })).sort((a, b) => b.at.localeCompare(a.at)),
    });
    opened++;
  }
  // Close after 14 days with no new report.
  for (const inc of incidents.filter((i) => i.state === "Open")) {
    if (+now - +new Date(inc.last_update_at) > CLOSE_DAYS * 864e5) {
      inc.state = "Closed"; inc.closed_at = at; inc.close_reason = `No new report for ${CLOSE_DAYS} days`; closed++;
    }
  }
  const open = incidents.filter((i) => i.state === "Open");
  const done = incidents.filter((i) => i.state === "Closed" && +now - +new Date(i.closed_at ?? at) <= 7 * 864e5);
  return { incidents: [...open, ...done], added, opened, closed, dropped };
}
