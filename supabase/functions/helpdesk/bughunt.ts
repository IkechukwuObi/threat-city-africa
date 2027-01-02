/**
 * Themba's bug hunt: checks that look for real defects in what the site shows, not just whether the
 * jobs ran. Pure functions over the live data files, so the same checks run in the help desk and in
 * tests. Every check only reports. Fixes stay with the help desk's safe runtime actions or a person.
 *
 *  - shape: a live file that is empty, the wrong type, or missing the list the site draws from;
 *  - numbers: totals that do not add up (open cases, closed archive, desk counts, scoreboard);
 *  - text: raw HTML or entities in titles people read;
 *  - tagging: a story filed as a data breach that is not about security;
 *  - headlines: too few security headlines for the city view to lead with news;
 *  - city view: what each city actually pins and lists, built with the same code the browser runs,
 *    fails when blocklist and scanning items are more than a third of the pins or rows, or the
 *    first row is not a headline or a flaw;
 *  - facts: agent written lines that name a CVE, a South African place or a large number that the
 *    record behind them does not contain (a likely made-up detail).
 */
import { isSecurity, namedPlaceOf, rankHeadlines, type NewsItem } from "./headlines.ts";
import { CITIES, alertList, cityAlerts } from "./city.ts";
import type { ThreatEvent } from "./types.ts";

export type Finding = { check: string; ok: boolean; finding: string };

type Files = Record<string, unknown>;
const obj = (x: unknown): Record<string, unknown> | null =>
  x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

/** The list each live file must carry for the site to draw anything. */
export const REQUIRED: Record<string, string> = {
  "events.json": "events",
  "news.json": "items",
  "soc.json": "cases",
  "desk.json": "segments",
  "closed_cases.json": "cases",
  "sources.json": "groups",
};

export function checkShape(files: Files): Finding[] {
  const out: Finding[] = [];
  for (const [name, key] of Object.entries(REQUIRED)) {
    const body = obj(files[name]);
    if (!body) out.push({ check: "shape", ok: false, finding: `${name} is missing or is not an object` });
    else if (!Array.isArray(body[key])) out.push({ check: "shape", ok: false, finding: `${name} has no ${key} list` });
    else if (!arr(body[key]).length && name !== "closed_cases.json")
      out.push({ check: "shape", ok: false, finding: `${name} has an empty ${key} list, so that part of the site shows nothing` });
  }
  if (!out.length) out.push({ check: "shape", ok: true, finding: `All ${Object.keys(REQUIRED).length} main files have the lists the site draws from` });
  return out;
}

// Fraud and corruption cases have their own lane and stay out of the cyber counts (Ike, 22 Dec).
const isOpen = (c: { state?: string; stage?: number | string; lane?: string }) => c.state !== "Closed" && Number(c.stage) !== 6 && c.lane !== "fraud";

export function checkNumbers(files: Files): Finding[] {
  const out: Finding[] = [];
  const soc = obj(files["soc.json"]);
  if (soc) {
    const cases = arr(soc.cases) as { state?: string; stage?: number }[];
    const open = cases.filter(isOpen).length;
    const said = Number(obj(soc.counts)?.open);
    if (Number.isFinite(said) && said !== open)
      out.push({ check: "numbers", ok: false, finding: `The desk says ${said} open cases but the case list holds ${open}` });
  }
  const closed = obj(files["closed_cases.json"]);
  if (closed) {
    const total = Number(closed.total);
    const n = arr(closed.cases).length;
    if (Number.isFinite(total) && total !== n)
      out.push({ check: "numbers", ok: false, finding: `The closed cases archive says ${total} but lists ${n}` });
  }
  const desk = obj(files["desk.json"]);
  if (desk) {
    const segs = arr(desk.segments) as { kind?: string; sa?: boolean }[];
    const c = obj(desk.counts) ?? {};
    const news = segs.filter((s) => s.kind === "news").length;
    const sa = segs.filter((s) => s.kind === "news" && s.sa).length;
    if (Number.isFinite(Number(c.news)) && Number(c.news) < news)
      out.push({ check: "numbers", ok: false, finding: `The desk counts ${c.news} news stories but shows ${news}` });
    if (Number.isFinite(Number(c.sa_news)) && Number(c.sa_news) < sa)
      out.push({ check: "numbers", ok: false, finding: `The desk counts ${c.sa_news} South African stories but shows ${sa}` });
  }
  const sb = obj(files["scoreboard.json"]);
  if (sb && ["tp", "fp", "fn", "tn", "n"].every((k) => Number.isFinite(Number(sb[k])))) {
    const [tp, fp, fn, tn, n] = ["tp", "fp", "fn", "tn", "n"].map((k) => Number(sb[k]));
    if (tp + fp + fn + tn !== n) out.push({ check: "numbers", ok: false, finding: `The scoreboard's four counts add to ${tp + fp + fn + tn}, not its total of ${n}` });
    const p = tp + fp ? tp / (tp + fp) : null;
    if (p !== null && Number.isFinite(Number(sb.precision)) && Math.abs(Number(sb.precision) - p) > 0.011)
      out.push({ check: "numbers", ok: false, finding: `The scoreboard shows precision ${sb.precision} but its counts give ${p.toFixed(2)}` });
  }
  if (!out.length) out.push({ check: "numbers", ok: true, finding: "Open cases, the closed archive, desk counts and the scoreboard all add up" });
  return out;
}

const HTMLISH = /&(?:nbsp|amp|quot|#\d+);|<\/?[a-z][^>]*>/i;

export function checkText(files: Files): Finding[] {
  const out: Finding[] = [];
  const events = arr(obj(files["events.json"])?.events) as ThreatEvent[];
  const news = arr(obj(files["news.json"])?.items) as NewsItem[];
  for (const t of [...events.map((e) => e.title), ...news.map((n) => n.title)])
    if (typeof t === "string" && HTMLISH.test(t)) out.push({ check: "text", ok: false, finding: `A title shows raw HTML: "${t.slice(0, 80)}"` });
  for (const e of events)
    // The Fraud and corruption lane is not about security by design (2 Jan: a KZN bribery story was flagged).
    if (e.kind === "breach" && e.lane !== "fraud" && !isSecurity(e.title, e.detail ?? ""))
      out.push({ check: "tagging", ok: false, finding: `"${e.title.slice(0, 70)}" is filed as a data breach but is not about security` });
  if (!out.length) out.push({ check: "text", ok: true, finding: "Titles are clean and every breach story is about security" });
  return out;
}

export function checkHeadlines(files: Files, now = Date.now()): Finding[] {
  const events = arr(obj(files["events.json"])?.events) as ThreatEvent[];
  const news = arr(obj(files["news.json"])?.items) as NewsItem[];
  const heads = rankHeadlines(news, events, now);
  const sa = heads.filter((h) => h.sa).length;
  const newest = Math.max(0, ...heads.map((h) => (h.published ? Date.parse(h.published) : 0)).filter(Number.isFinite));
  const hours = newest ? Math.round((now - newest) / 36e5) : null;
  if (heads.length < 3)
    return [{ check: "headlines", ok: false, finding: `Only ${heads.length} security headlines, so the city view falls back to blocklist and scanning items` }];
  if (hours !== null && hours > 24)
    return [{ check: "headlines", ok: false, finding: `The newest security headline is ${hours} hours old, so the city view leads with old news` }];
  return [{ check: "headlines", ok: true, finding: `${heads.length} security headlines, ${sa} South African, lead the city view` }];
}

const CVE = /\bCVE-\d{4}-\d{4,7}\b/gi;
const BIGNUM = /\b\d{1,3}(?:[ ,]\d{3})+\b|\b\d{4,}\b/g;
const digits = (s: string) => s.replace(/[ ,]/g, "");
// Ids and dates are not counts: CVE-2022-32793, TC-20261216-011, 2026-12-18T19:45.
const IDS = /\b[A-Z]{2,}-\d[\d-]*\b|\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?/gi;

/** One agent written line against the record behind it. Returns what the line names that the record does not. */
export function unsupported(line: string, source: string): string[] {
  const src = source.toLowerCase();
  const srcNums = new Set((source.replace(IDS, " ").match(BIGNUM) ?? []).map(digits));
  const out: string[] = [];
  for (const c of line.match(CVE) ?? []) if (!src.includes(c.toLowerCase())) out.push(c.toUpperCase());
  const clean = line.replace(IDS, " ");
  for (const m of clean.matchAll(BIGNUM)) {
    const n = m[0];
    const d = digits(n);
    if (/^(19|20)\d\d$/.test(d)) continue; // a year
    if (srcNums.has(d)) continue;
    // "about 5,700": a rounded count holds when the record has a number within 5 percent of it.
    if (/about\s+$/i.test(clean.slice(Math.max(0, (m.index ?? 0) - 8), m.index)) && [...srcNums].some((s) => Math.abs(+s - +d) <= +d * 0.05)) continue;
    out.push(n);
  }
  const p = namedPlaceOf(line);
  if (p && !src.includes(p.name.toLowerCase()) && !namedPlaceOf(source)) out.push(p.name);
  return [...new Set(out)];
}

/** Every agent written desk line, checked against its finding or story. */
export function checkFacts(files: Files, max = 5): Finding[] {
  const desk = obj(files["desk.json"]);
  const events = arr(obj(files["events.json"])?.events) as (ThreatEvent & Record<string, unknown>)[];
  const news = arr(obj(files["news.json"])?.items) as NewsItem[];
  const cases = arr(obj(files["soc.json"])?.cases) as Record<string, unknown>[];
  const byEvent = new Map(events.map((e) => [e.id, e]));
  const out: Finding[] = [];
  let lines = 0;
  for (const seg of arr(desk?.segments) as { id: string; kind: string; event_id?: string; title: string; place?: string; url?: string; lines?: { agent: string; text: string }[] }[]) {
    const ev = seg.event_id ? byEvent.get(seg.event_id) : undefined;
    const story = news.find((n) => n.title === seg.title || (seg.url && n.url === seg.url));
    const kase = seg.event_id ? cases.find((c) => c.event_id === seg.event_id) : undefined;
    // The record behind the segment: its own fields, the finding, the story and the case.
    const source = JSON.stringify({ seg: { ...seg, lines: undefined }, ev, story, kase });
    for (const l of seg.lines ?? []) {
      lines++;
      const bad = unsupported(l.text, source);
      if (bad.length && out.length < max)
        out.push({ check: "facts", ok: false, finding: `${l.agent}'s line on "${seg.title.slice(0, 60)}" names ${bad.join(", ")}, which its record does not contain` });
    }
  }
  if (!out.length) out.push({ check: "facts", ok: true, finding: `${lines} agent written desk lines checked: every CVE, place and large number is in the record behind it` });
  return out;
}

const NOISY = new Set(["traffic", "home", "noise"]);

/** The city view as a visitor sees it, for every city: built from the live files with the site's own code. */
export function checkCityView(files: Files, now = Date.now()): Finding[] {
  const events = arr(obj(files["events.json"])?.events) as ThreatEvent[];
  const news = arr(obj(files["news.json"])?.items) as NewsItem[];
  const arcs = arr(obj(files["latest.json"])?.arcs) as never[];
  const heads = rankHeadlines(news, events, now);
  const out: Finding[] = [];
  const seen: string[] = [];
  for (const city of CITIES) {
    const shots = cityAlerts(city, arcs, events, {}, heads);
    const pins = shots.filter((s) => s.mapped !== false);
    const rows = alertList(shots);
    const noisyPins = pins.filter((s) => NOISY.has(s.kind ?? "traffic")).length;
    const noisyRows = rows.filter((s) => NOISY.has(s.kind ?? "traffic")).length;
    const first = rows[0];
    const problems: string[] = [];
    if (!rows.length) problems.push("the alerts list is empty");
    if (pins.length && noisyPins / pins.length > 1 / 3) problems.push(`${noisyPins} of ${pins.length} map pins are blocklist or scanning items`);
    if (rows.length && noisyRows / rows.length > 1 / 3) problems.push(`${noisyRows} of ${rows.length} alert rows are blocklist or scanning items`);
    if (first && first.kind !== "headline" && first.kind !== "flaw") problems.push("the first alert is not a headline or a flaw");
    if (problems.length) out.push({ check: "cityview", ok: false, finding: `${city.name} city view: ${problems.join("; ")}` });
    else seen.push(`${city.name} opens on "${(first?.caption ?? "").slice(0, 60)}"`);
  }
  if (!out.length) out.push({ check: "cityview", ok: true, finding: `City view leads with news and flaws in every city. ${seen.join(". ")}` });
  return out;
}

/**
 * Phone layout, for every open case: the things that pushed cases past a phone screen before (long
 * unbroken words such as links or ids, very long titles, a case with no lines to read aloud). The
 * site wraps them now; this names any case that would test that, so a new kind of case is caught
 * the day it appears. Runs on every new case, every 15 minutes.
 */
export function checkPhone(files: Files): Finding[] {
  const cases = (arr(obj(files["soc.json"])?.cases) as { id?: string; state?: string; title?: string; thread?: { text?: string }[] }[]).filter((c) => c.state !== "Closed");
  const problems: string[] = [];
  for (const c of cases) {
    const words = [c.title ?? "", ...(c.thread ?? []).map((t) => t.text ?? "")].join(" ").split(/\s+/);
    const long = words.find((w) => w.length > 45 && !/^https?:\/\//.test(w));
    if (long) problems.push(`${c.id} has a ${long.length} letter word with no break ("${long.slice(0, 30)}...")`);
    if ((c.title ?? "").length > 160) problems.push(`${c.id} has a ${(c.title ?? "").length} letter title`);
    if (!(c.thread ?? []).length) problems.push(`${c.id} has no lines to show or read aloud`);
  }
  return [problems.length
    ? { check: "phone", ok: false, finding: `Phone layout risk on ${problems.length} open case${problems.length === 1 ? "" : "s"}: ${problems.slice(0, 4).join("; ")}` }
    : { check: "phone", ok: true, finding: `All ${cases.length} open cases fit a phone: no unbroken long words, titles a phone can wrap, every case has lines` }];
}

export function bugHunt(files: Files, now = Date.now()): Finding[] {
  return [...checkShape(files), ...checkNumbers(files), ...checkText(files), ...checkHeadlines(files, now), ...checkCityView(files, now), ...checkFacts(files), ...checkPhone(files)];
}
