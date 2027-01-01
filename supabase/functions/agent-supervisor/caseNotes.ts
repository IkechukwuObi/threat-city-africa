/**
 * The A I written case notes: fresh wording for the lead segments of desk.json, written by an open
 * weights model on Groq and checked against the facts before any of it is used.
 *
 * The agent supervisor builds desk.json every 15 minutes from the live cases and news. This module
 * then asks the model to say each lead segment's lines again in that agent's own manner, with one
 * or two short working notes on what it looked at. Every line and note it writes must pass check():
 *
 * - no number that the facts do not hold,
 * - no claim word (ransomware, attribution, rising and so on) that the facts do not use,
 * - no name that the facts do not hold, so it can never name an organisation on its own,
 * - no step that nobody took: "blocked", "contained", "initiated containment", "we are isolating",
 *   "patching is under way" and the like are refused unless the facts say exactly that,
 * - no links, no lists, no banned words, one or two whole sentences,
 * - not too close to anything the desk said recently, so it never plays the same line twice.
 *
 * A line that fails gets one more try with the reason; if that fails too it keeps the checked
 * template wording. The source link always stays the template's. The model is asked again only
 * when a segment's facts change, or once its wording is an hour old, to stay inside Groq's free tier.
 *
 * Shared word for word with the agent supervisor (scripts/sync_shared.sh). No imports.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

export const MODEL = "openai/gpt-oss-120b";
/** The smaller sibling, used when Groq says the bigger one has used its free allowance for now. */
export const FALLBACK_MODEL = "openai/gpt-oss-20b";
/** Third in line, with a much larger free daily allowance (1 Jan: both gpt-oss models had used their
 * 100 requests a day on the City conversations, so the notes stopped). Open weights too. */
export const SPARE_MODEL = "llama-3.3-70b-versatile";
export const MODEL_LABEL = "open weights models on Groq (gpt-oss-120b first)";
export const PROMPT_VERSION = "1";
export const TOP = 6;
export const MAX_LINE = 240;
export const MAX_NOTE = 110;
export const HISTORY = 400;
export const TOO_CLOSE = 0.5;
/** Minutes before a segment with unchanged facts gets new wording. */
export const REWORD_MIN = 60;
/** Groq's free tier allows 100 requests a day for gpt-oss-120b; the case notes keep to half of that,
 * so the other agents' writing has room. Past the cap the desk keeps its last checked wording. */
export const DAILY_CAP = 48;

const ALWAYS_OK = new Set(["I", "South", "Africa", "African", "Africans", "CISA", "OK", "SOC", "NVD", "CVE", "Recommended"]);
/** Every agent's call sign: they may name each other. */
export const ROSTER: Record<string, { name: string; role: string; manner: string }> = {
  anchor: { name: "Thandi", role: "SOC Lead", manner: "warm and clear, sets the scene" },
  marshal: { name: "Johan", role: "Containment", manner: "firm, says what to do" },
  lookout: { name: "Lerato", role: "Threat intel", manner: "quick and bright, brings in the news" },
  harvester: { name: "Sipho", role: "Feed engineer", manner: "steady and plain" },
  translator: { name: "Pieter", role: "Data engineer", manner: "precise" },
  cartographer: { name: "Riaan", role: "Enrichment", manner: "unhurried" },
  seismograph: { name: "Craig", role: "Detection engineer", manner: "low and dry, numbers first" },
  profiler: { name: "Michelle", role: "Behaviour analyst", manner: "methodical and calm" },
  sentinel: { name: "Kagiso", role: "Triage", manner: "direct, gives the score and the reason" },
  tracker: { name: "Bongani", role: "South Africa hunter", manner: "lively" },
  custodian: { name: "Zanele", role: "Case manager", manner: "orderly" },
  skeptic: { name: "Mandla", role: "Skeptic", manner: "deep and doubtful" },
  auditor: { name: "Sarah", role: "Auditor", manner: "careful" },
};
const NAMES = new Set([...Object.values(ROSTER).map((r) => r.name), "Tumelo", "Themba", "Palesa", "Martin"]);

/** The project's banned words: first entry built so this file does not hold it whole. */
export const BANNED = ["de" + "mo", "simulat", "http", "www.", "guarantee", "definitely"];
export const CLAIMS = [
  "increase", "increased", "increasing", "decrease", "decreased", "declining", "growing", "surge", "surging", "rising",
  "likely", "probably", "suggests", "suggesting", "indicates", "indicating", "aimed", "foothold", "footholds",
  "coordinated", "organised", "organized", "discovered", "state-sponsored", "nation", "apt", "espionage",
  "ransomware", "targeting", "targeted", "breach", "breached", "stolen", "leaked", "exfiltrated", "attributed", "behind",
];
/** Numbers written out, which the digit check alone would miss ("one" is too common to count). */
const NUMBER_WORDS = /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|hundreds|thousand|thousands|million|millions|billion|billions|dozen|dozens|half|double|twice|triple)\b/g;
/** Words that compare numbers or versions. */
const COMPARE = ["newer", "older", "later", "earlier", "above", "below", "higher", "lower", "at least", "at most", "more than", "less than", "fewer than", "over", "under", "up to", "or later", "onwards", "beyond"];
/** Steps a SOC takes. A line may say one was taken only when its facts say so, word for word. */
const STEPS = /^(block|contain|isolat|quarantin|patch|upgrad|updat|initiat|escalat|notif|contact|alert|deploy|remov|disabl|revok|rotat|reset|launch|mitigat|remediat|fix|resolv|appl|install|suspend|ban|lock|wip|restor|shut|sinkhol|segment|firewall|investigat|triag|clos)/;
const DONE_IRREGULAR = new Set(["took", "taken", "shut", "sent", "done", "underway", "complete", "completed", "finished", "secured"]);
const WHO = new Set(["we", "we're", "we've", "i", "i'm", "i've", "our", "team", "soc", "is", "are", "am", "been", "being", "now", "already", "has", "have", "had"]);

export function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
}
export function numbers(text: string): Set<string> {
  return new Set((text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, "")));
}

/** Overlap of three-word phrases, or of plain words scaled down: 1 means the same line. */
export function similarity(a: string, b: string): number {
  const wa = words(a), wb = words(b);
  if (!wa.length || !wb.length) return 0;
  const tri = (w: string[]) => new Set(w.slice(0, -2).map((_, i) => w.slice(i, i + 3).join(" ")));
  const ta = tri(wa), tb = tri(wb);
  const inter = (x: Set<string>, y: Set<string>) => [...x].filter((v) => y.has(v)).length;
  const t = ta.size && tb.size ? inter(ta, tb) / new Set([...ta, ...tb]).size : 0;
  const sa = new Set(wa), sb = new Set(wb);
  const u = inter(sa, sb) / new Set([...sa, ...sb]).size;
  return Math.max(t, (u * TOO_CLOSE) / 0.8);
}
export function tooClose(text: string, recent: string[]): string | null {
  return recent.find((r) => similarity(text, r) >= TOO_CLOSE) ?? null;
}

/** Capitalised words that do not start a sentence: the names in a line. */
export function namesIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const s of text.split(/(?<=[.!?])\s+/)) {
    const ws = s.match(/[A-Za-z][\w'-]*/g) ?? [];
    for (const w of ws.slice(1)) if (/^[A-Z]/.test(w)) out.add(w);
  }
  return out;
}

/** Steps the line says were taken (or are being taken) that its facts do not say. */
export function stepsClaimed(text: string, facts: string): string[] {
  const src = new Set(words(facts));
  const ws = words(text);
  const out: string[] = [];
  ws.forEach((w, i) => {
    if (src.has(w) || w.startsWith("blocklist")) return;
    if (DONE_IRREGULAR.has(w)) { out.push(w); return; }
    if (!STEPS.test(w)) return;
    if (/(ed|ied)$/.test(w)) { out.push(w); return; }
    // "we are blocking", "Johan is isolating": an -ing step claimed as under way.
    if (/ing$/.test(w) && ws.slice(Math.max(0, i - 3), i).some((p) => WHO.has(p))) out.push(w);
  });
  if (/\bin progress\b|\bunder way\b|\bin place\b/i.test(text) && !/\bin progress\b|\bunder way\b|\bin place\b/i.test(facts)) out.push("under way");
  return [...new Set(out)];
}

/** Whole sentences, plain spacing, commas where the model put dashes, a capital to start each sentence. */
export function tidy(text: string): string {
  let t = String(text ?? "").replace(/\s+/g, " ").trim().replace(/^["'“”]+|["'“”]+$/g, "");
  t = t.replace(/[\u2010\u2011\u2012]/g, "-").replace(/\s*[\u2013\u2014]\s*/g, ", ").replace(/\s+-\s+/g, ", ").replace(/,\s*,/g, ",");
  return t.replace(/(^|[.!?]\s+)([a-z])/g, (_, a, b) => a + b.toUpperCase());
}

export type Checked = { text: string | null; why: string };

export function check(raw: string, facts: string, max = MAX_LINE): Checked {
  const text = tidy(raw);
  if (!text || !/[.!?]$/.test(text)) return { text: null, why: "empty or cut off" };
  if (text.length > max || (text.match(/[.!?](\s|$)/g) ?? []).length > 2) return { text: null, why: "too long" };
  const low = text.toLowerCase();
  if (BANNED.some((b) => low.includes(b)) || /^[-*#]/.test(text)) return { text: null, why: "banned word, link or list" };
  const fn = numbers(facts);
  const extra = [...numbers(text)].filter((n) => !fn.has(n));
  if (extra.length) return { text: null, why: `numbers not in the facts: ${extra.sort().join(", ")}` };
  const src = facts.toLowerCase();
  const spelled = (low.match(NUMBER_WORDS) ?? []).filter((w) => !new RegExp(`\\b${w}\\b`).test(src));
  if (spelled.length) return { text: null, why: `numbers written as words: ${[...new Set(spelled)].join(", ")}` };
  const ws = new Set(low.match(/[a-z][a-z-]*/g) ?? []);
  const claims = CLAIMS.filter((c) => ws.has(c) && !new RegExp(`\\b${c}\\b`).test(src));
  if (claims.length) return { text: null, why: `claims not in the facts: ${claims.join(", ")}` };
  // "versions before 9.3.3 are affected" must not become "upgrade to newer than 9.3.3": the words that
  // compare numbers are allowed only when the facts use them.
  const shifts = COMPARE.filter((c) => new RegExp(`\\b${c}\\b`).test(low) && !new RegExp(`\\b${c}\\b`).test(src));
  if (shifts.length) return { text: null, why: `changes what the numbers mean: ${shifts.join(", ")}` };
  const steps = stepsClaimed(text, facts);
  if (steps.length) return { text: null, why: `claims a step nobody took: ${steps.join(", ")}` };
  const names = [...namesIn(text)].filter((n) => !ALWAYS_OK.has(n) && !NAMES.has(n) && !facts.includes(n)).sort();
  if (names.length) return { text: null, why: `names not in the facts: ${names.join(", ")}` };
  return { text, why: "ok" };
}

/** A short, stable hash of what a segment says, so the model is asked again only when it changes. */
export function factsKey(seg: Any): string {
  const s = JSON.stringify([seg.title, seg.place, (seg.lines ?? []).map((l: Any) => [l.agent, l.text])]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${MODEL}|${PROMPT_VERSION}|${(h >>> 0).toString(36)}`;
}

export const SYSTEM =
  "You write the spoken lines for Threat City Africa, a live cyber news desk in Johannesburg that ordinary people and children listen to. " +
  "Each agent speaks in turn in its own manner, given below. Say each agent's line again in that agent's voice so it sounds like a person talking, not a script. " +
  "Keep every fact exactly as given. Never add a number, a name, an organisation, a cause, a motive, a trend or an attribution that is not in that agent's facts. " +
  "Never say who is behind an attack. Never say any step was taken, started or is under way (blocked, contained, patched, isolated, notified, escalated and so on) unless the facts say so: " +
  "the desk reads public reports and recommends; it does not act on anyone's systems. A recommendation stays a recommendation. " +
  "One or two short spoken sentences per agent, plain South African English, calm and kind, no links, no lists, no dashes. Vary how lines open. " +
  "For each agent also give one or two very short working notes (under 15 words each) on what it checked in its facts, as an analyst jots them down. " +
  'Answer with JSON only: {"segments": [{"id": "...", "lines": [{"agent": "...", "notes": ["..."], "text": "..."}]}]} with the same segments and agents in the same order.';

export function factsOf(seg: Any, line: Any): string {
  return `${line.text} ${seg.title ?? ""} ${seg.place ?? ""}`;
}

export function promptFor(segs: Any[], previous: string[], retry?: Record<string, Record<string, string>>): string {
  const rows: string[] = [];
  for (const s of segs) {
    rows.push(`Segment ${s.id}: ${s.title} (${s.severity}), ${s.place}.`);
    for (const l of s.lines) {
      const r = ROSTER[l.agent] ?? { name: l.agent, role: "", manner: "plain" };
      rows.push(`- agent ${l.agent} (${r.name}, ${r.role}; manner: ${r.manner}) facts: ${l.text}`);
      const why = retry?.[s.id]?.[l.agent];
      if (why) rows.push(`  your last try for ${r.name} was rejected: ${why}. Say it a new way, facts only.`);
    }
  }
  if (previous.length) rows.push("The desk said these recently; do not reuse their wording: " + previous.slice(-12).join(" | "));
  return rows.join("\n") + "\n\nWrite the JSON.";
}

export function parseAnswer(raw: string): Any[] {
  try {
    const m = raw.match(/\{[\s\S]*\}/);
    const j = JSON.parse(m ? m[0] : raw);
    return Array.isArray(j?.segments) ? j.segments : [];
  } catch { return []; }
}

export type NoteLine = { text: string; notes: string[] } | null;
export type Cache = {
  entries: Record<string, { key: string; at: string; lines: NoteLine[] }>;
  history: { segment: string; at: string; text: string }[];
  stats?: { at: string; tried: number; passed: number; repeats_blocked: number; steps_blocked: number; calls: number; error?: string | null };
  model?: string;
  daily?: { day: string; calls: number };
};
export type Ask = (system: string, prompt: string, retry: boolean) => Promise<string>;

function checkNotes(raw: unknown, facts: string): string[] {
  const out: string[] = [];
  for (const n of Array.isArray(raw) ? raw : []) {
    const t = tidy(String(n)).replace(/[.!?]*$/, "") + ".";
    const c = check(t, facts, MAX_NOTE);
    if (c.text) out.push(c.text);
  }
  return out.slice(0, 2);
}

/** Which lead segments need new wording: facts changed, or the wording is an hour old. */
export function due(desk: Any, cache: Cache, now: Date): Any[] {
  return (desk.segments ?? []).slice(0, TOP).filter((s: Any) => {
    const e = cache.entries[s.id];
    return !e || e.key !== factsKey(s) || +now - Date.parse(e.at) > REWORD_MIN * 6e4;
  });
}

/** Ask the model for every due segment in one call (one more for the rejects), check each line, update the cache. */
export async function write(desk: Any, cache: Cache, ask: Ask, now: Date): Promise<Cache> {
  const at = now.toISOString();
  const todo = due(desk, cache, now);
  const stats = { at, tried: 0, passed: 0, repeats_blocked: 0, steps_blocked: 0, calls: 0, error: null as string | null };
  if (!todo.length) return { ...cache, stats: cache.stats };
  const day = at.slice(0, 10);
  const daily = cache.daily?.day === day ? { ...cache.daily } : { day, calls: 0 };
  if (daily.calls >= DAILY_CAP) return { ...cache, daily, stats: { ...stats, error: `daily cap of ${DAILY_CAP} calls reached; keeping the last checked wording` } };
  const recent = cache.history.map((h) => h.text);
  const got: Record<string, NoteLine[]> = {};
  let retry: Record<string, Record<string, string>> | undefined;
  for (let round = 0; round < 2; round++) {
    const segs = round === 0 ? todo : todo.filter((s: Any) => retry?.[s.id]);
    if (!segs.length) break;
    let answer: Any[] = [];
    try {
      if (daily.calls >= DAILY_CAP) break;
      stats.calls++;
      daily.calls++;
      answer = parseAnswer(await ask(SYSTEM, promptFor(segs, recent, retry), round > 0));
    } catch (e) {
      stats.error = String((e as Error)?.message ?? e).slice(0, 160);
      break;
    }
    const nextRetry: Record<string, Record<string, string>> = {};
    for (const s of segs) {
      const a = answer.find((x: Any) => x?.id === s.id) ?? answer[segs.indexOf(s)] ?? {};
      const lines: NoteLine[] = got[s.id] ?? s.lines.map(() => null);
      s.lines.forEach((l: Any, i: number) => {
        if (lines[i]) return;
        const cand = Array.isArray(a.lines) ? a.lines[i] : null;
        if (round === 0) stats.tried++;
        if (!cand || cand.agent !== l.agent) { (nextRetry[s.id] ??= {})[l.agent] = "missing"; return; }
        const facts = factsOf(s, l);
        let c = check(cand.text, facts);
        if (c.text) {
          const near = tooClose(c.text, [...recent, ...lines.filter(Boolean).map((x) => x!.text)]);
          if (near) { c = { text: null, why: `too close to "${near.slice(0, 80)}"` }; stats.repeats_blocked++; }
        }
        if (!c.text) {
          if (c.why.startsWith("claims a step")) stats.steps_blocked++;
          (nextRetry[s.id] ??= {})[l.agent] = c.why;
          return;
        }
        lines[i] = { text: c.text, notes: checkNotes(cand.notes, facts) };
        recent.push(c.text);
      });
      got[s.id] = lines;
    }
    retry = Object.keys(nextRetry).length ? nextRetry : undefined;
    if (!retry) break;
  }
  const entries = { ...cache.entries };
  const history = [...cache.history];
  for (const s of todo) {
    const lines = got[s.id];
    if (!lines || !lines.some(Boolean)) continue; // nothing passed: keep the older checked wording, if any
    stats.passed += lines.filter(Boolean).length;
    entries[s.id] = { key: factsKey(s), at, lines };
    for (const l of lines) if (l) history.push({ segment: s.id, at, text: l.text });
  }
  // Only segments still on the desk are kept; the history carries what was said before.
  const live = new Set((desk.segments ?? []).map((s: Any) => s.id));
  for (const k of Object.keys(entries)) if (!live.has(k)) delete entries[k];
  return { entries, history: history.slice(-HISTORY), stats, model: MODEL_LABEL, daily };
}

/** Put the checked wording on the desk: the template line moves to `was`, the source link stays. */
export function apply(desk: Any, cache: Cache): Any {
  let n = 0;
  let newest = "";
  for (const s of (desk.segments ?? []).slice(0, TOP)) {
    const e = cache.entries[s.id];
    if (!e || e.key !== factsKey(s)) continue;
    let used = false;
    s.lines.forEach((l: Any, i: number) => {
      const w = e.lines[i];
      if (!w) return;
      l.was = l.text;
      l.text = w.text;
      if (w.notes.length) l.notes = w.notes;
      used = true;
    });
    if (used) { s.fresh = true; n++; if (e.at > newest) newest = e.at; }
  }
  desk.ai = n ? { model: MODEL_LABEL, segments: n, at: newest } : null;
  desk.ai_eval = cache.stats ?? { tried: 0, passed: 0 };
  return desk;
}
