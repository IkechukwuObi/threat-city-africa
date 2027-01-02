/**
 * The desk's consistency check, and the text it checks. One file, copied word for word into the
 * Supabase refresh functions (scripts/sync_shared.sh), so the site and the refreshes run the
 * same rules.
 *
 * Every line the agents say about the queue (the SOC Lead's line, the shift handover, the case
 * briefs, Mandla's fact-check tally) is built here from the case and finding data. checkDesk then
 * reads each line back against that data, and checks each panel's age. Tumelo runs it on every
 * refresh: a failed rule opens a health case, the line is held back, and the site shows a warning.
 *
 * No imports, plain data in and out, so it runs in the browser, in Deno and under vitest.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export type Check = { id: string; panel: string; ok: boolean; detail: string };
export type Consistency = { at: string; ok: boolean; passed: number; total: number; checks: Check[] };

const SEV_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
const fmt = (n: number) => Math.round(n).toLocaleString("en-ZA").replace(/ /g, " ");
// Counts are rounded the way a presenter says them (Ike, 22 Dec: exact counts changed every refresh,
// went stale in agent lines and left voice clips unrecorded).
const about = (x: number) => {
  const v = Math.round(Number(x));
  if (!Number.isFinite(v)) return "";
  if (v < 100) return String(v);
  const step = v < 1000 ? 10 : v < 100000 ? 100 : 1000;
  const r = Math.round(v / step) * step;
  return `${r === v ? "" : "about "}${r.toLocaleString("en-US")}`;
};
/** Fraud and corruption stories have their own lane (Ike, 22 Dec): they are not cyber incidents, so
 * no cyber count, handover or SOC Lead line counts them. */
export const isFraudLane = (c: Any) => c?.lane === "fraud";
const isOpen = (c: Any) => c && c.state !== "Closed" && !isFraudLane(c);
const urgentOf = (cases: Any[]) =>
  cases
    .filter((c) => isOpen(c) && (c.severity === "critical" || c.severity === "high"))
    .sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9) || String(a.opened_at).localeCompare(String(b.opened_at)));

const LABEL: Record<string, string> = {
  "SSH brute force": "SSH brute force",
  "Web attack": "web application attacks",
  "Mail abuse": "mail server abuse",
  Scanning: "scanning",
  "Compromised host": "compromised hosts",
};
const label = (cat: string) => (LABEL[cat] ?? String(cat ?? "attacks")).toLowerCase();
const SHORT: Record<string, string> = { "United States of America": "the United States", "United Kingdom": "the United Kingdom", Netherlands: "the Netherlands", "Russian Federation": "Russia" };
const place = (c: string | null | undefined) => SHORT[c ?? ""] ?? c ?? "an unknown country";

function addedWhen(dateAdded: string, now: Date) {
  const days = Math.max(0, Math.round((+new Date(now.toISOString().slice(0, 10)) - +new Date(String(dateAdded).slice(0, 10))) / 864e5));
  return days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

/**
 * The anchor's brief for one case, read first when a visitor plays the case: what is happening
 * and why it matters, who it touches, then the case status and score, then the next step. Two or
 * three sentences, built only from the finding's own fields.
 */
export function caseBrief(c: Any, e: Any | null | undefined, now: Date): string {
  const sev = String(c.severity ?? e?.severity ?? "medium");
  const score = Math.round(Number(c.score ?? e?.score ?? 0));
  const status = `Case ${c.id} is open at ${String(c.state ?? "New").toLowerCase()}, scored ${score}, ${sev}.`;
  const next = c.playbook?.steps?.[0] ? ` Advisory: ${String(c.playbook.steps[0]).replace(/\.$/, "")}.` : "";
  const urgent = sev === "critical" ? "Urgent. " : "";
  if (!e) return `${urgent}${c.title}. ${status}${next}`;
  if (e.kind === "exploited") {
    const product = String(e.title).replace(/ under active exploitation$/i, "");
    const added = /CISA added it on (\d{4}-\d{2}-\d{2})/.exec(e.detail ?? "")?.[1];
    const ransom = /ransomware/i.test(e.detail ?? "") ? ", and CISA links it to ransomware campaigns" : "";
    const what = `${urgent}${product} is under active exploitation: CISA confirmed attacks on ${e.cve ?? "this flaw"}${added ? ` and added it to its catalogue ${addedWhen(added, now)}` : ""}${ransom}.`;
    const who = ` Any organisation running ${product}, in South Africa or anywhere, should treat exposed systems as at risk.`;
    return `${what}${who} ${status}${next}`;
  }
  if (e.kind === "home") {
    const where = e.region ? `, most of them placed in ${e.region}` : "";
    return `${urgent}${about(e.metric ?? 0)} South African addresses are on public blocklists right now${where}. They are likely compromised local machines, a job for ISPs and the national CSIRT. ${status}${next}`;
  }
  if (e.kind === "network") {
    return `${urgent}SANS ISC sensors logged ${about(e.metric ?? 0)} hostile connections from the busiest scanning ranges in ${place(e.country)}. Scanning like this looks for exposed services, South African ones included. ${status}${next}`;
  }
  if (e.kind === "breach") {
    const by = e.source_name ? `, reported by ${e.source_name}` : "";
    const sa = e.lane === "fraud" ? " It sits in the Fraud and corruption lane: a South African story, not a cyber incident, so it stays out of the cyber counts." : e.iso2 === "ZA" ? " It is a South African breach." : "";
    return `${urgent}${String(e.title).replace(/\.$/, "")}${by}.${sa} ${status}${next}`;
  }
  const za = Number(e.analysis?.za_sources ?? 0);
  const who = za > 0
    ? ` ${about(za)} South African addresses show the same behaviour this cycle.`
    : " No South African addresses show the same behaviour this cycle.";
  return `${urgent}${about(e.metric ?? 0)} addresses in ${place(e.country)} are on public blocklists for ${label(e.category)} this cycle.${who} ${status}${next}`;
}

/** The SOC Lead's line: spoken only when a critical or high case is open, about the first of them. */
export function socLead(cases: Any[], events: Any[], now: Date): { case_id: string; severity: string; count: number; text: string } | null {
  const urgent = urgentOf(cases);
  if (!urgent.length) return null;
  const c = urgent[0];
  const e = events.find((x) => x.id === c.event_id);
  const n = urgent.length;
  const lead = n === 1 ? "One critical or high case is open." : `${n} critical or high cases are open, and this is the first to work.`;
  return { case_id: c.id, severity: c.severity, count: n, text: `${lead} ${caseBrief(c, e, now)}` };
}

/** Zanele's shift handover, named by Johannesburg time. */
export function handover(cases: Any[], now: Date) {
  const hour = +new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", hour: "2-digit", hour12: false }).format(now) % 24;
  // Bands: morning 06 to 12, afternoon 12 to 18, evening 18 to 22, night 22 to 06.
  const [name, startHour] =
    hour >= 22 || hour < 6 ? ["Night shift", 22] : hour >= 18 ? ["Evening shift", 18] : hour >= 12 ? ["Afternoon shift", 12] : ["Morning shift", 6];
  const start = new Date(+now - (((hour - startHour + 24) % 24) * 36e5 + now.getUTCMinutes() * 6e4));
  const open = cases.filter(isOpen);
  const tiers: Record<string, number> = { L1: 0, L2: 0, L3: 0 };
  for (const c of open) if (c.tier) tiers[c.tier] = (tiers[c.tier] ?? 0) + 1;
  const since = cases.filter((c) => +new Date(c.opened_at) >= +start).length;
  const closed = cases.filter((c) => c.state === "Closed" && +new Date(c.updated_at ?? c.opened_at) >= +start).length;
  const breached = open.filter((c) => c.sla?.state === "breached");
  const risk = open.filter((c) => c.sla?.state === "at risk");
  const top = [...open].sort((a, b) => (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9) || String(a.opened_at).localeCompare(String(b.opened_at))).slice(0, 3);
  const parts = [`${name} handover from Zanele. ${open.length} open: ${tiers.L1} at L1 triage, ${tiers.L2} at L2 investigation, ${tiers.L3} at L3 response.`, `This shift: ${since} opened, ${closed} closed.`];
  if (breached.length) parts.push(`${breached.length} past their SLA: ${breached.slice(0, 3).map((c) => c.id).join(", ")}.`);
  if (risk.length) parts.push(`${risk.length} close to their SLA.`);
  if (top.length) parts.push("Watch first: " + top.map((c) => `${c.id}, ${c.title}`).join("; ") + ".");
  return { shift: name, started: start.toISOString(), at: now.toISOString(), by: "Zanele", open: open.length, text: parts.join(" ") };
}

/** Mandla's tally: every individual check run on the findings now on the desk. */
export function buzaTally(events: Any[]) {
  let checks = 0, passed = 0, held = 0, findings = 0;
  for (const e of events) {
    if (!e?.checks) continue;
    findings++;
    const total = Number(e.checks.total ?? 1);
    checks += total;
    passed += Number(e.checks.passed ?? (e.checks.verdict === "pass" ? total : 0));
    if (e.checks.verdict !== "pass") held++;
  }
  return { findings, checks, passed, held_or_capped: held };
}

/**
 * A recommendation must be something an organisation can act on: it names a version, a number, a
 * CVE, a link, a date or a specific setting, and it does not lean on vague or internal wording.
 */
const VAGUE = /\b(asset inventory|as (needed|appropriate)|where (appropriate|applicable)|if applicable|widen the hunt|best practices?|monitor (the situation|closely)|stay vigilant|be aware|review (the )?logs?\.?$|take (appropriate|necessary) (action|steps)|our (environment|network|systems))\b/i;
const ANCHOR = /(\d|https:\/\/|CVE-\d{4}-\d+|sshd_config|PasswordAuthentication|SMTP AUTH|multi factor|OWASP|Core Rule Set|DNS|firewall|backups?|abuse desk|Cybersecurity Hub|SAPS|Hawks)/i;
export function vagueStep(step: string): string | null {
  const s = String(step ?? "").trim();
  if (s.length < 25) return "too short to act on";
  const v = VAGUE.exec(s);
  if (v) return `vague wording: "${v[0]}"`;
  if (!ANCHOR.test(s)) return "names no version, number, CVE, link, date or specific setting";
  return null;
}

const minutes = (iso: string | null | undefined, now: Date) => (iso ? (+now - +new Date(iso)) / 6e4 : Infinity);

/**
 * Reads every agent line back against the data, and checks each panel's age.
 * ages: panel name to the time its data was last written, such as { "Attack data": latest.generated_at }.
 */
export function checkDesk(input: { soc: Any; events: Any; latest?: Any; ages?: Record<string, string | null | undefined>; maxAgeMin?: number; now: Date }): Consistency {
  const { soc, now } = input;
  const evs: Any[] = input.events?.events ?? [];
  const cases: Any[] = soc?.cases ?? [];
  const open = cases.filter(isOpen);
  const out: Check[] = [];
  const add = (id: string, panel: string, ok: boolean, detail: string) => out.push({ id, panel, ok, detail });

  // The SOC Lead: speaks if and only if a critical or high case is open, about one of them.
  const urgent = urgentOf(cases);
  const lead = soc?.lead ?? null;
  if (urgent.length && !lead) add("lead", "SOC Lead", false, `${urgent.length} critical or high case${urgent.length === 1 ? " is" : "s are"} open (${urgent.map((c) => c.id).join(", ")}), but the SOC Lead has no line.`);
  else if (!urgent.length && lead) add("lead", "SOC Lead", false, `The SOC Lead speaks about ${lead.case_id}, but no critical or high case is open.`);
  else if (lead) {
    const c = urgent.find((x) => x.id === lead.case_id);
    const nums = new RegExp(`\\b${urgent.length === 1 ? "One" : urgent.length}\\b critical or high`);
    if (!c) add("lead", "SOC Lead", false, `The SOC Lead speaks about ${lead.case_id}, which is not an open critical or high case.`);
    else if (lead.severity !== c.severity || !String(lead.text).includes(`, ${c.severity}.`)) add("lead", "SOC Lead", false, `The SOC Lead calls ${c.id} ${lead.severity}, the case says ${c.severity}.`);
    else if (!nums.test(String(lead.text))) add("lead", "SOC Lead", false, `The SOC Lead's count does not match the ${urgent.length} critical or high cases open.`);
    else add("lead", "SOC Lead", true, `Speaks about ${c.id}, ${c.severity}; ${urgent.length} critical or high open.`);
  } else add("lead", "SOC Lead", true, "No critical or high case open, and the SOC Lead is quiet.");

  // Counts and the handover. Every count is checked against the case list itself, not against
  // another count (Themba found 0 high counted while 7 high cases were open, 21 Dec).
  const want = deskCounts(cases, evs);
  const off = (["critical", "high", "medium", "low"] as const).filter((k) => (soc?.counts?.[k] ?? 0) !== want[k]);
  add("severity-count", "Case queue", !off.length, off.length ? `The desk counts ${off.map((k) => `${soc?.counts?.[k] ?? 0} ${k}`).join(", ")}, the open cases hold ${off.map((k) => `${want[k]} ${k}`).join(", ")}.` : `Severity counts match the ${open.length} open cases.`);
  const counted = soc?.counts?.open;
  add("open-count", "Case queue", counted === open.length, counted === open.length ? `${open.length} open cases, as counted.` : `The desk counts ${counted ?? "nothing"} open, the queue holds ${open.length}.`);
  const h = soc?.handover?.text ?? "";
  const hm = /(\d+) open:/.exec(h);
  if (!h) add("handover", "Shift handover", true, "No handover yet.");
  else add("handover", "Shift handover", !!hm && +hm[1] === open.length, hm && +hm[1] === open.length ? `Handover says ${hm[1]} open, matching the queue.` : `Handover says ${hm?.[1] ?? "no count"} open, the queue holds ${open.length}.`);

  // Case briefs: the case id, score and severity in each brief match its case.
  const bad = open.filter((c) => {
    const b = (c.thread ?? []).find((t: Any) => t.kind === "brief");
    return b && !(String(b.text).includes(`Case ${c.id} `) && String(b.text).includes(`scored ${Math.round(c.score ?? 0)}, ${c.severity}.`));
  });
  add("briefs", "Case briefs", bad.length === 0, bad.length ? `${bad.length} brief${bad.length === 1 ? "" : "s"} disagree with the case: ${bad.slice(0, 3).map((c) => c.id).join(", ")}.` : "Every brief matches its case's score and severity.");

  // Advisories: every recommendation on an open case is specific enough to act on.
  const vague: string[] = [];
  for (const c of open) for (const st of c.playbook?.steps ?? []) { const why = vagueStep(st); if (why) vague.push(`${c.id} (${why})`); }
  add("advisories", "Advisories", vague.length === 0, vague.length ? `${vague.length} recommendation${vague.length === 1 ? " is" : "s are"} too vague to act on: ${vague.slice(0, 3).join(", ")}.` : "Every recommendation names a version, number, link, date or specific setting.");

  // Headlines and cases point at findings that exist, with the same severity.
  const byId = new Map(evs.map((e) => [e.id, e]));
  const missingHead = (input.events?.headline ?? []).filter((id: string) => !byId.has(id));
  add("headline", "Headlines", missingHead.length === 0, missingHead.length ? `Headline names findings that are not on the desk: ${missingHead.join(", ")}.` : "Every headline points at a finding on the desk.");
  const sevOff = open.filter((c) => { const e = byId.get(c.event_id); return e && !c.missed && e.severity !== c.severity; });
  add("case-severity", "Case queue", sevOff.length === 0, sevOff.length ? `${sevOff.length} case${sevOff.length === 1 ? "'s" : "s'"} severity differs from its finding: ${sevOff.slice(0, 3).map((c) => c.id).join(", ")}.` : "Every case's severity matches its finding.");

  // Mandla's tile: the tally the site shows is the tally of the checks on the desk now.
  const shown = soc?.false_positives?.this_refresh;
  const real = buzaTally(evs);
  const buzaOk = !!shown && shown.checks === real.checks && shown.passed === real.passed && shown.held_or_capped === real.held_or_capped;
  add("buza", "Fact-checked by Mandla", buzaOk, buzaOk ? `${real.passed} of ${real.checks} checks passed on ${real.findings} findings.` : `Mandla's tile says ${shown ? `${shown.passed ?? "?"} of ${shown.checks ?? "?"}` : "nothing"}, the findings carry ${real.passed} of ${real.checks}.`);

  // South Africa: the home finding's count is the headline count.
  const home = byId.get("home-za");
  if (home && input.latest?.totals) add("za-count", "South Africa", home.metric === input.latest.totals.za_sources, home.metric === input.latest.totals.za_sources ? `${home.metric} South African addresses in both.` : `The finding says ${home.metric} South African addresses, the totals say ${input.latest.totals.za_sources}.`);

  // Freshness: every panel was written within the last two refreshes.
  const max = input.maxAgeMin ?? 35;
  for (const [panel, iso] of Object.entries(input.ages ?? {})) {
    const m = minutes(iso, now);
    add(`fresh:${panel}`, panel, m <= max, m <= max ? `Updated ${Math.max(0, Math.round(m))} min ago.` : iso ? `Last updated ${Math.round(m)} min ago, past the ${max} min limit.` : "Never updated.");
  }
  const passed = out.filter((c) => c.ok).length;
  return { at: now.toISOString(), ok: passed === out.length, passed, total: out.length, checks: out };
}

/**
 * Writes every agent line from the data, then checks it. A line that still fails is held back,
 * so the desk never shows a claim its own data contradicts.
 */
export function finishDesk(soc: Any, events: Any, latest: Any, ages: Record<string, string | null | undefined>, now: Date) {
  const evs: Any[] = events?.events ?? [];
  const byId = new Map(evs.map((e) => [e.id, e]));
  const cases: Any[] = soc.cases ?? [];
  for (const c of cases) {
    if (!c || c.state === "Closed") continue;
    // A vague recommendation is held back, never shown.
    if (c.playbook?.steps) c.playbook = { ...c.playbook, steps: c.playbook.steps.filter((st: string) => !vagueStep(st)) };
    const brief = { at: now.toISOString(), agent: "Thandi", title: "Anchor", kind: "brief", text: caseBrief(c, byId.get(c.event_id), now) };
    c.thread = [brief, ...(c.thread ?? []).filter((t: Any) => t.kind !== "brief")];
  }
  soc.counts = { ...(soc.counts ?? {}), ...deskCounts(cases, evs) };
  soc.handover = handover(cases, now);
  soc.lead = socLead(cases, evs, now);
  const tally = buzaTally(evs);
  const day = now.toISOString().slice(0, 10);
  const prevDay = soc.false_positives?.today?.day === day ? soc.false_positives.today : { day, checks: 0, refreshes: 0 };
  soc.false_positives = { ...(soc.false_positives ?? {}), this_refresh: tally, today: { day, checks: prevDay.checks + tally.checks, refreshes: prevDay.refreshes + 1 } };
  const result = checkDesk({ soc, events, latest, ages, now });
  for (const c of result.checks) {
    if (c.ok) continue;
    if (c.id === "lead") soc.lead = null;
    if (c.id === "handover") soc.handover = { ...soc.handover, held: true };
  }
  soc.lead_held = result.checks.some((c) => c.id === "lead" && !c.ok);
  soc.consistency = result;
  return result;
}

/** Tumelo's side: a failed rule opens a health case, a rule that passes again closes it. */
export function healthCases(sources: Any, result: Consistency, now: Date) {
  if (!sources) return sources;
  const at = now.toISOString();
  const cs: Any[] = sources.cases ?? [];
  const seq: Record<string, number> = { ...(sources.seq ?? {}) };
  for (const c of cs) { const m = /^HC-(\d{8})-(\d{3})$/.exec(c.id ?? ""); if (m) seq[m[1]] = Math.max(seq[m[1]] ?? 0, +m[2]); }
  for (const chk of result.checks) {
    const key = `consistency:${chk.id}`;
    const open = cs.find((c) => c.state === "Open" && c.key === key);
    if (!chk.ok && !open) {
      const d = at.slice(0, 10).replace(/-/g, "");
      seq[d] = (seq[d] ?? 0) + 1;
      cs.unshift({ id: `HC-${d}-${String(seq[d]).padStart(3, "0")}`, key, title: `${chk.panel} disagrees with the data`, severity: "medium", state: "Open", opened_at: at, updated_at: at, owner: "Tumelo", history: [{ at, agent: "Tumelo", state: "Open", note: `Opened by the consistency check: ${chk.detail} The line is held back until it matches.` }] });
    } else if (!chk.ok && open) {
      open.updated_at = at;
    } else if (chk.ok && open) {
      open.state = "Closed"; open.close_reason = "the consistency check passes again"; open.updated_at = at;
      open.history = [...(open.history ?? []), { at, agent: "Tumelo", state: "Closed", note: `Closed: ${chk.detail}` }];
    }
  }
  const openHc = cs.filter((c) => c.state === "Open");
  return {
    ...sources, seq, consistency: { at: result.at, ok: result.ok, passed: result.passed, total: result.total },
    cases: [...openHc, ...cs.filter((c) => c.state !== "Open" && +now - +new Date(c.updated_at) <= 48 * 36e5).slice(0, 10)],
  };
}

/** Blocklist and scanning findings (waves, busy scanning ranges, South African listed addresses). */
const NOISE_KINDS = new Set(["wave", "network", "home"]);
/**
 * Ike's rule: blocklist and scanning items stay at or under a third of the findings list when there
 * is enough news and exploited flaws to fill it. Keeps the biggest ones, never drops a finding that a
 * headline or an open case points at, and keeps at least three so the hum of the internet is still
 * counted. Returns the list in its original order.
 */
export function capNoise(events: Any[], keepIds: Iterable<string> = [], max = 9): Any[] {
  const keep = new Set(keepIds);
  const others = events.filter((e) => !NOISE_KINDS.has(e?.kind)).length;
  const cap = Math.min(max, Math.max(3, Math.floor(others / 2)));
  const noisy = events.filter((e) => NOISE_KINDS.has(e?.kind));
  if (noisy.length <= cap) return events;
  const pinned = noisy.filter((e) => keep.has(e.id));
  const rest = noisy.filter((e) => !keep.has(e.id)).sort((a, b) => (b.metric ?? b.score ?? 0) - (a.metric ?? a.score ?? 0));
  const kept = new Set([...pinned, ...rest.slice(0, Math.max(0, cap - pinned.length))].map((e) => e.id));
  return events.filter((e) => !NOISE_KINDS.has(e?.kind) || kept.has(e.id));
}

/** The desk's counts, worked out from the open cases and the findings every time, never carried
 * over from an earlier file. */
export function deskCounts(cases: Any[], events: Any[]) {
  const open = cases.filter(isOpen);
  const sev = (k: string) => open.filter((c) => c.severity === k).length;
  const st = (k: string) => events.filter((e) => e?.analysis?.anomaly?.state === k).length;
  return { open: open.length, critical: sev("critical"), high: sev("high"), medium: sev("medium"), low: sev("low"), rising: st("rising"), spikes: st("spike") };
}

/**
 * Themba hands what he cannot fix to Tumelo, the pipeline health analyst (Ike asked on 21 Dec why
 * nobody picked up her escalations: they only went to her log). Each escalation from her latest run
 * becomes a health case owned by Tumelo, with what Themba found and what was already tried, and
 * Tumelo's read of the evidence he holds. It closes by itself once Themba's run no longer flags it.
 */
export function sizaHandoff(sources: Any, helpdesk: Any, now: Date) {
  if (!sources || !helpdesk) return sources;
  const at = now.toISOString();
  const cs: Any[] = [...(sources.cases ?? [])];
  const seq: Record<string, number> = { ...(sources.seq ?? {}) };
  for (const c of cs) { const m = /^HC-(\d{8})-(\d{3})$/.exec(c.id ?? ""); if (m) seq[m[1]] = Math.max(seq[m[1]] ?? 0, +m[2]); }
  const norm = (t: string) => String(t ?? "").toLowerCase().replace(/\d+/g, "#").replace(/\s+/g, " ").slice(0, 80);
  const esc: Any[] = (helpdesk.checks ?? []).filter((c: Any) => c?.escalated);
  const live = new Set(esc.map((c) => `siza:${c.check_name}:${norm(c.finding)}`));
  const groups: Record<string, string> = { feeds: "the source status Tumelo keeps", pull: "the pull times", data: "the file ages", schedule: "the job timetable", agents: "the agent run log", duplicates: "the case list", numbers: "the case list", access: "the access rules" };
  for (const c of esc) {
    const key = `siza:${c.check_name}:${norm(c.finding)}`;
    const open = cs.find((x) => x.state === "Open" && x.key === key);
    if (open) { open.updated_at = at; continue; }
    const d = at.slice(0, 10).replace(/-/g, "");
    seq[d] = (seq[d] ?? 0) + 1;
    const tried = c.action && c.action !== "None" ? ` Themba already tried: ${c.action}${c.after_state ? ` (after: ${c.after_state})` : ""}.` : "";
    // Ike's rule (22 Dec): a problem seen 3 or more times is a repeat, and Themba fixes it in code on
    // his morning run (tested, pushed, checked live, rolled back if checks fail, reported after).
    const rep = (helpdesk.repeats ?? []).find((r: Any) => r.check === c.check_name && norm(r.finding) === norm(c.finding));
    const next = rep
      ? `Seen ${rep.times} times, so it is a repeat: Themba fixes it in code on his morning run, tests it, checks it live and rolls it back if any check fails. Tumelo keeps this case open until it clears.`
      : groups[c.check_name]
      ? `Tumelo checks it against ${groups[c.check_name]} on every refresh and closes this case when it clears. If it comes back 3 times, Themba fixes it in code.`
      : "This needs a code fix. If it comes back 3 times, Themba fixes it in code on his morning run.";
    cs.unshift({ id: `HC-${d}-${String(seq[d]).padStart(3, "0")}`, key, title: `Themba asked for help: ${c.check_name}`, severity: c.check_name === "access" ? "high" : "medium", state: "Open", opened_at: at, updated_at: at, owner: "Tumelo",
      history: [
        { at, agent: "Themba", state: "Open", note: `Handed to Tumelo: ${c.finding}.${tried}` },
        { at, agent: "Tumelo", state: "Open", note: `Picked up. ${next}` },
      ] });
  }
  for (const x of cs) {
    if (x.state !== "Open" || !String(x.key ?? "").startsWith("siza:") || live.has(x.key)) continue;
    x.state = "Closed"; x.close_reason = "Themba's latest run no longer flags it"; x.updated_at = at;
    x.history = [...(x.history ?? []), { at, agent: "Tumelo", state: "Closed", note: "Closed: Themba's latest run no longer flags it." }];
  }
  return { ...sources, seq, cases: cs };
}

// ---------- Provenance: confidence, observation times and corrections on every case ----------
// Asked for on 2 Jan after a comment on the AI Lounge post: publish a confidence label, when each
// finding was first seen and last confirmed, and a history of every correction, so anyone reading
// or pulling the data can tell a fresh, confirmed signal from a stale or unconfirmed one.

export type Confidence = { label: "Confirmed" | "Likely" | "Unverified"; reason: string };
export type Correction = { at: string; what: "severity" | "lane" | "headline" | "organisation" | "closed"; from?: string | null; to?: string | null; text: string; times?: number };

const dayOfSast = (iso: string) => new Date(+new Date(iso) + 2 * 3600e3).toISOString().slice(0, 10);
const dateSast = (iso: string) => new Date(iso).toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", year: "numeric" });
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** The confidence label, from the sources actually behind the case; never from the score alone. */
export function confidenceOf(c: Any): Confidence {
  const id = String(c.event_id ?? "");
  const prim = c.corroboration?.primary;
  if (prim?.source) return { label: "Confirmed", reason: `${prim.source} published it${prim.at ? ` on ${dateSast(prim.at)}` : ""}: the organisation's own notice or an official South African source${(c.corroboration.confirmed_by ?? []).length ? `, and ${plural(c.corroboration.confirmed_by.length, "outlet")} confirm it` : ""}.` };
  if (id.startsWith("kev-") || /under active exploitation/i.test(String(c.title ?? ""))) return { label: "Confirmed", reason: "CISA's Known Exploited Vulnerabilities catalogue lists it as exploited in the wild." };
  if (id.startsWith("breach-")) {
    const outlets = Math.max(Number(c.metric ?? 0), 1 + (c.corroboration?.confirmed_by ?? []).length);
    const kind = c.lane === "fraud" ? "news report" : "reported breach";
    return outlets >= 2
      ? { label: "Likely", reason: `${outlets} separate outlets report it. No notice from the organisation or an official source yet, so it is a ${kind}, not a confirmed one.` }
      : { label: "Unverified", reason: `One outlet so far${(c.verdict?.factors?.[0] ?? "").match(/: (.+)$/)?.[1] ? ` (${(c.verdict.factors[0].match(/: (.+)$/) as RegExpMatchArray)[1]})` : ""}. It waits for a second source or an official notice.` };
  }
  // Feed cases are counted directly from public blocklists and sensors: observed data, not a claim.
  const call = String(c.verdict?.call ?? "");
  if (/confirmed/i.test(call)) return { label: "Confirmed", reason: "Counted directly on public threat feeds, and a second list or check agrees. This is observed data, not a news claim." };
  return { label: "Likely", reason: "Counted directly on one public threat feed. No second list has confirmed it yet." };
}

/** What a correction says, in plain words. */
function correctionText(what: Correction["what"], from: string | null, to: string | null, c: Any, prevMetric?: number): string {
  if (what === "severity") {
    const m = Number(c.metric ?? 0);
    const why = prevMetric != null && m !== prevMetric && String(c.event_id ?? "").startsWith("breach-") ? `, because ${plural(m, "outlet")} now report it, not ${prevMetric}` : ", as the latest data moved its score";
    return `Severity changed from ${from} to ${to}${why}.`;
  }
  if (what === "lane") return to === "fraud" ? "Moved to the Fraud and corruption lane: a bribery, fraud or corruption story, not a cyber attack." : "Moved back to the cyber queue: the latest report names a cyber attack.";
  if (what === "headline") return `Headline updated to the newest report. It read: "${from}".`;
  if (what === "organisation") return from ? `Named organisation changed from ${from} to ${to ?? "no name"}.` : `Organisation named as ${to}, once a report named it.`;
  return `Closed as a correction: ${String(to ?? "").replace(/\.$/, "")}.`;
}

/** Earlier changes already in a case's record, for cases opened before corrections were kept. */
function backfill(c: Any): Correction[] {
  const out: Correction[] = [];
  for (const h of [...(c.history ?? []), ...(c.thread ?? []).map((t: Any) => ({ at: t.at, note: t.text }))]) {
    const note = String(h.note ?? "");
    const sev = note.match(/^Severity changed from (\w+) to (\w+)/) ?? note.match(/^I (?:lowered|raised) it from (\w+) to (\w+)/);
    if (sev && h.at) out.push({ at: h.at, what: "severity", from: sev[1], to: sev[2], text: `Severity changed from ${sev[1]} to ${sev[2]}.` });
    else if (/^Moved to the Fraud and corruption lane/.test(note) && h.at && !out.some((x) => x.what === "lane")) out.push({ at: h.at, what: "lane", from: null, to: "fraud", text: correctionText("lane", null, "fraud", c) });
    else if (/^Closed: the headline is commentary|^Merged into /.test(note) && h.at) out.push({ at: h.at, what: "closed", from: null, to: note, text: `Closed as a correction: ${note.replace(/^Closed: /, "").replace(/\.$/, "")}.` });
  }
  // A case's history and its timeline both carry the same step: keep each change once.
  const seen = new Set<string>();
  return out.filter((x) => (seen.has(`${x.what}|${x.at}`) ? false : (seen.add(`${x.what}|${x.at}`), true))).sort((a, b) => a.at.localeCompare(b.at));
}

const CORRECTING_CLOSE = /^(Not an incident|Merged into|No South African link|Outside South Africa)/i;

/**
 * Stamps every case with its confidence, its observation times and its correction history. Run by
 * each refresh on the cases it owns just before it writes soc.json. "owns" marks the cases this
 * refresh matched against its sources this run, so only those get a new last confirmed time.
 */
export function stampProvenance(cases: Any[], at: string, owns: (c: Any) => boolean): void {
  for (const c of cases) {
    const mine = owns(c);
    const prev = c.prov ?? null;
    let corr: Correction[] = Array.isArray(c.corrections) ? c.corrections : backfill(c);
    const add = (what: Correction["what"], from: string | null, to: string | null) => {
      const last = corr[corr.length - 1];
      // Back and forth on one day is one entry with a count, so a swinging score does not bury the log.
      if (last && last.what === what && (what === "severity" || what === "headline") && dayOfSast(last.at) === dayOfSast(at)) {
        last.to = to; last.at = at; last.times = (last.times ?? 1) + 1;
        last.text = what === "severity"
          ? (last.from === to ? `Severity moved between ${last.from} and ${from} ${last.times} times today as outlets picked the story up and dropped it; it is ${to} again.` : `Severity changed from ${last.from} to ${to}, ${last.times} changes today as outlets picked the story up and dropped it.`)
          : correctionText("headline", last.from ?? null, to, c);
        return;
      }
      corr.push({ at, what, from, to, text: correctionText(what, from, to, c, prev?.metric) });
    };
    if (prev && mine) {
      if (prev.severity && c.severity && prev.severity !== c.severity) add("severity", prev.severity, c.severity);
      if ((prev.lane ?? null) !== (c.lane ?? null)) add("lane", prev.lane ?? "cyber", c.lane ?? "cyber");
      if (prev.title && c.title && prev.title !== c.title) add("headline", prev.title, c.title);
      if ((prev.organisation ?? null) !== (c.organisation ?? null) && (c.organisation || prev.organisation)) add("organisation", prev.organisation ?? null, c.organisation ?? null);
      if (prev.state !== "Closed" && c.state === "Closed" && CORRECTING_CLOSE.test(String(c.close_reason ?? ""))) add("closed", prev.state, String(c.close_reason));
    }
    c.corrections = corr.slice(-20);
    const first = c.observed?.first_seen ?? c.first_opened ?? c.opened_at ?? at;
    const stillCarried = mine && c.state !== "Closed" && Number(c.missed ?? 0) === 0;
    c.observed = {
      first_seen: first,
      last_confirmed: stillCarried ? at : c.observed?.last_confirmed ?? c.updated_at ?? first,
      note: "Times are UTC in the data and shown in SAST on the site. Last confirmed is the last refresh that found the story still on its sources.",
    };
    c.confidence = confidenceOf(c);
    if (mine) c.prov = { severity: c.severity ?? null, lane: c.lane ?? null, title: c.title ?? null, organisation: c.organisation ?? null, state: c.state ?? null, metric: Number(c.metric ?? 0) };
  }
}
