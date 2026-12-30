// New (opened in the last 24 hours) or resurfaced (Ike, 30 Dec: "if any case has been resurfaced, it should be stated that this case
// is resurfaced because of 1, 2, 3 ... This case is new ... I need to be seeing new cases"). Worked out
// from each case's own log: when it opened, and each new report the agents logged since.

type Entry = { at: string; agent?: string; text: string; kind?: string };
type CaseLike = { opened_at?: string; thread?: Entry[] };

/** A log line that says a new report came in: another outlet, the story back in the news, more outlets. */
const NEW_REPORT = /back in the news|reports it again|now report it|outlets now report|new report|also reported by|confirmed by|disclosed/i;

export type Fresh = {
  tag: "new" | "resurfaced" | null;
  /** Each reason the case came back, newest last, in the agents' own words from the log. */
  reasons: { at: string; agent?: string; text: string }[];
  /** When the case last had something new: it opened, or a new report came in. */
  lastNew: string | null;
};

export function freshness(c: CaseLike, now = Date.now()): Fresh {
  const opened = c.opened_at ? +new Date(c.opened_at) : NaN;
  const reports = (c.thread ?? []).filter((t) => t.at && NEW_REPORT.test(t.text) && (!isFinite(opened) || +new Date(t.at) > opened + 3600e3));
  const last = [c.opened_at, ...reports.map((r) => r.at)].filter(Boolean).sort().pop() ?? null;
  if (isFinite(opened) && now - opened <= 24 * 3600e3) return { tag: "new", reasons: [], lastNew: last };
  const recent = reports.filter((r) => now - +new Date(r.at) <= 48 * 3600e3);
  if (recent.length) return { tag: "resurfaced", reasons: recent.map((r) => ({ at: r.at, agent: r.agent, text: r.text })), lastNew: last };
  return { tag: null, reasons: [], lastNew: last };
}

/** New cases first, then resurfaced ones, then the rest, each group in its existing order. */
export function freshRank(c: CaseLike, now = Date.now()): number {
  const t = freshness(c, now).tag;
  return t === "new" ? 0 : t === "resurfaced" ? 1 : 2;
}
