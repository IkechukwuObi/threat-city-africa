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
};
export type Archive = { generated_at: string; rule: string; total: number; cases: ClosedCase[] };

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
    title: String(c.title ?? c.id),
    severity: String(c.severity ?? "medium"),
    place: c.place ?? null,
    opened_at: c.opened_at,
    closed_at,
    closed_by: closing?.agent ?? null,
    reason,
    minutes_open: Number.isFinite(mins) ? mins : 0,
    steps: hist.slice(-12).map((h) => ({ at: h.at, agent: h.agent, state: h.state, note: h.note })),
  };
}

/** Merge tonight's closed cases into the archive, newest closed first, keeping what was there. */
export function archiveClosed(prev: Partial<Archive> | null | undefined, cases: AnyCase[], at: string): Archive {
  const byId = new Map<string, ClosedCase>();
  for (const c of prev?.cases ?? []) if (c?.id) byId.set(c.id, c);
  for (const c of cases) {
    const k = toClosed(c);
    if (k) byId.set(k.id, k);
  }
  const all = [...byId.values()].sort((a, b) => b.closed_at.localeCompare(a.closed_at));
  return {
    generated_at: at,
    rule: "Every case the desk closes, kept for good, with its real open and close times.",
    total: all.length,
    cases: all.slice(0, MAX),
  };
}

/** "2 h 15 min", "3 d 4 h", "40 min". */
export function durationText(mins: number): string {
  if (mins < 60) return `${mins} min`;
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  return d ? `${d} d ${h} h` : `${h} h${m ? ` ${m} min` : ""}`;
}
