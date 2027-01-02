/**
 * The closed case archive: every case the desk closes is kept here for good, with when it opened,
 * when it closed, who closed it, why, and its steps. The desk itself only shows closed cases for
 * 24 hours; this file is the record. Built from the cases' own stored times, nothing estimated.
 * Shared with the Supabase functions (scripts/sync_shared.sh copies it).
 */
export type CaseStep = { at: string; agent?: string; state?: string; note?: string };
export type ClosedCase = {
  id: string;
  title: string;
  severity: string;
  place: string | null;
  opened_at: string;
  closed_at: string;
  closed_by: string | null;
  reason: string;
  minutes_open: number;
  steps: CaseStep[];
  /** The story this case belongs to: its finding's id, or its headline's words. */
  story?: string;
  /** How many times this story was closed, and when it was first opened. */
  times?: number;
  first_opened?: string;
  /** Provenance kept with the closed case (2 Jan): its confidence, when it was seen, and its corrections. */
  confidence?: { label: string; reason: string };
  observed?: { first_seen: string; last_confirmed: string };
  corrections?: { at: string; what: string; text: string }[];
};
export type Archive = { generated_at: string; rule: string; total: number; cases: ClosedCase[]; stories?: number; closings?: number };

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-", hellip: "..." };
/** Text with HTML codes turned into the characters they stand for, twice over for codes that came
 * double encoded (an "&amp;nbsp;" becomes a space, not "&nbsp;"). */
export function cleanText(x: unknown): string {
  let t = String(x ?? "");
  for (let i = 0; i < 3 && /&(#\d+|#x[0-9a-f]+|[a-z]+);/i.test(t); i++)
    t = t.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
  return t.replace(/\u00a0/g, " ").replace(/\s{2,}/g, " ").trim();
}
/** Clean every case's title and timeline text in place. */
export function cleanCases(cases: AnyCase[]): AnyCase[] {
  for (const c of cases ?? []) {
    if (!c) continue;
    if (c.title) c.title = cleanText(c.title);
    for (const t of c.thread ?? []) if (t?.text) t.text = cleanText(t.text);
    for (const h of c.history ?? []) if (h?.note) h.note = cleanText(h.note);
  }
  return cases;
}
/** The story a case belongs to, so the archive shows each story once. */
export function storyOf(c: { event_id?: string; story?: string; title?: string }): string {
  if (c.story) return c.story;
  if (c.event_id) return String(c.event_id);
  return "t:" + cleanText(c.title).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 3).slice(0, 8).sort().join(" ");
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyCase = Record<string, any>;

const MAX = 2000;

/** One closed case as the archive keeps it, or null if the case is not closed. */
export function toClosed(c: AnyCase): ClosedCase | null {
  if (!c || c.state !== "Closed" || !c.id || !c.opened_at) return null;
  const hist: CaseStep[] = Array.isArray(c.history) ? c.history : [];
  const closing = [...hist].reverse().find((h) => h.state === "Closed");
  const closed_at = closing?.at ?? c.updated_at ?? c.opened_at;
  const mins = Math.max(0, Math.round((Date.parse(closed_at) - Date.parse(c.opened_at)) / 60000));
  const reason = String(c.close_reason ?? closing?.note ?? "Closed").replace(/^Closed:\s*/i, "").replace(/\.$/, "");
  return {
    id: String(c.id),
    title: cleanText(c.title ?? c.id),
    severity: String(c.severity ?? "medium"),
    place: c.place ?? null,
    opened_at: c.opened_at,
    closed_at,
    closed_by: closing?.agent ?? null,
    reason,
    minutes_open: Number.isFinite(mins) ? mins : 0,
    steps: hist.slice(-12).map((h) => ({ at: h.at, agent: h.agent, state: h.state, note: cleanText(h.note) })),
    story: storyOf(c),
    ...(c.confidence ? { confidence: { label: String(c.confidence.label), reason: cleanText(c.confidence.reason) } } : {}),
    ...(c.observed?.first_seen ? { observed: { first_seen: c.observed.first_seen, last_confirmed: c.observed.last_confirmed ?? c.observed.first_seen } } : {}),
    ...(Array.isArray(c.corrections) && c.corrections.length ? { corrections: c.corrections.slice(-20).map((x: AnyCase) => ({ at: x.at, what: x.what, text: cleanText(x.text) })) } : {}),
  };
}

/** Merge tonight's closed cases into the archive, newest closed first, keeping what was there. */
export function archiveClosed(prev: Partial<Archive> | null | undefined, cases: AnyCase[], at: string): Archive {
  // One row per story (Ike's rule, 20 Dec; Themba found the file still held Toys R Us 57 times on
  // 21 Dec). A story that closes again keeps its row: the newest closing wins, and times counts
  // how often it closed. Copies merged into another case are not closings of their own.
  const byStoryKey = new Map<string, ClosedCase>();
  // Older rows were keyed by finding id or by headline, so one story could sit under two keys
  // (Toys R Us did): rows with the same headline words are the same story too.
  const headKey = (c: ClosedCase) => storyOf({ title: c.title });
  const byHead = new Map<string, string>();
  const put = (c: ClosedCase, fresh: boolean) => {
    if (/^Merged into /.test(c.reason ?? "")) return;
    let k = storyOf(c);
    const hk = headKey(c);
    if (!byStoryKey.has(k) && byHead.has(hk)) k = byHead.get(hk)!;
    byHead.set(hk, k);
    const row = { ...c, title: cleanText(c.title), story: k, times: c.times ?? 1, first_opened: c.first_opened ?? c.opened_at };
    const had = byStoryKey.get(k);
    if (!had) { byStoryKey.set(k, row); return; }
    // The same case seen again with the same closing is not a new closing.
    const same = had.id === row.id && had.closed_at === row.closed_at;
    const newer = row.closed_at > had.closed_at ? row : had;
    byStoryKey.set(k, {
      ...newer,
      times: same ? had.times! : fresh && had.id === row.id ? had.times! + 1 : had.times! + row.times!,
      first_opened: row.first_opened! < had.first_opened! ? row.first_opened : had.first_opened,
    });
  };
  for (const c of prev?.cases ?? []) if (c?.id) put(c, false);
  for (const c of cases) {
    const k = toClosed(c);
    if (k) put(k, true);
  }
  const all = [...byStoryKey.values()].sort((a, b) => b.closed_at.localeCompare(a.closed_at));
  return {
    generated_at: at,
    rule: "Every story the desk closes, kept for good, one row each, with its real open and close times and how often it closed.",
    total: all.length,
    stories: all.length,
    closings: all.reduce((n, c) => n + (c.times ?? 1), 0),
    cases: all.slice(0, MAX),
  };
}

/** "2 h 15 min", "3 d 4 h", "40 min". */
export function durationText(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  return d ? `${d} d ${h} h` : `${h} h${m ? ` ${m} min` : ""}`;
}

/** The archive shown one entry per story: the newest closing, and how many times that story was
 * opened and closed. */
export function byStory(cases: ClosedCase[]): (ClosedCase & { times: number; first_opened: string })[] {
  const out = new Map<string, ClosedCase & { times: number; first_opened: string }>();
  for (const c of cases) {
    const k = storyOf(c);
    const had = out.get(k);
    if (!had) out.set(k, { ...c, title: cleanText(c.title), times: c.times ?? 1, first_opened: c.first_opened ?? c.opened_at });
    else {
      had.times += c.times ?? 1;
      const f = c.first_opened ?? c.opened_at;
      if (f < had.first_opened) had.first_opened = f;
    }
  }
  return [...out.values()];
}
