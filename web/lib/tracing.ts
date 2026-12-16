/**
 * Langfuse tracing for the agents. Each refresh becomes one trace; each agent's work in it is a span
 * with its items, errors and timing; scores record decision quality (Buza's checks, the consistency
 * check, each agent's clean run); the voice step adds a generation with the ElevenLabs characters it
 * used. Keys come from Supabase secrets (LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_HOST or
 * LANGFUSE_BASE_URL). With no keys it sends nothing and says so. It never throws: tracing must not
 * stop a refresh. Shared with the Supabase functions (scripts/sync_shared.sh copies it).
 */
export type TraceBeat = { agent: string; started_at: string; finished_at: string; items: number; errors: number; note?: string | null };
export type TraceScore = { name: string; value: number; agent?: string; comment?: string };
export type TraceGeneration = { name: string; model: string; startTime: string; endTime: string; input?: string; output?: string; units: number; unit: "CHARACTERS" | "TOKENS"; costUsd?: number };
export type TraceResult = { sent: boolean; status?: number; reason?: string; events?: number; rejected?: number };

/** Read back the newest traces, to prove they landed. Returns names and times only. */
export async function recentTraces(env: (k: string) => string | undefined, limit = 10): Promise<{ ok: boolean; count?: number; names?: { name: string; at: string }[]; reason?: string }> {
  const cfg = langfuseConfig(env);
  if (!cfg) return { ok: false, reason: "no Langfuse keys set" };
  try {
    // Newer Langfuse versions retire the v1 traces list (410), so try the newer routes first.
    let r: Response | null = null;
    const tried: string[] = [];
    for (const path of [`/api/public/v2/traces?limit=${limit}`, `/api/public/v2/observations?limit=${limit}`, `/api/public/traces?limit=${limit}`, `/api/public/observations?limit=${limit}`]) {
      r = await fetch(`${cfg.host}${path}`, { headers: { Authorization: `Basic ${btoa(`${cfg.pub}:${cfg.sec}`)}` }, signal: AbortSignal.timeout(10000) });
      tried.push(`${path.split("?")[0]} ${r.status}`);
      if (r.ok) break;
    }
    if (!r || !r.ok) return { ok: false, reason: `Langfuse answered ${tried.join(", ")}` };
    const j = await r.json();
    const data = (j?.data ?? []) as { name?: string; timestamp?: string; startTime?: string; traceName?: string }[];
    return { ok: true, count: j?.meta?.totalItems ?? data.length, names: data.map((t) => ({ name: String(t.traceName ?? t.name ?? ""), at: String(t.timestamp ?? t.startTime ?? "") })) };
  } catch (e) {
    return { ok: false, reason: (e instanceof Error ? e.message : String(e)).slice(0, 160) };
  }
}

export function langfuseConfig(env: (k: string) => string | undefined) {
  const pub = env("LANGFUSE_PUBLIC_KEY"), sec = env("LANGFUSE_SECRET_KEY");
  const host = (env("LANGFUSE_HOST") ?? env("LANGFUSE_BASE_URL") ?? "https://cloud.langfuse.com").replace(/\/+$/, "");
  return pub && sec && /^https:\/\//.test(host) ? { pub, sec, host } : null;
}

const uid = () => crypto.randomUUID();

/** The Langfuse ingestion batch for one refresh. Pure, so it can be tested. */
export function traceBatch(refresh: string, startedAt: string, finishedAt: string, beats: TraceBeat[], scores: TraceScore[] = [], gens: TraceGeneration[] = []) {
  const traceId = uid();
  const ts = finishedAt;
  const batch: Record<string, unknown>[] = [
    { id: uid(), type: "trace-create", timestamp: ts, body: { id: traceId, name: refresh, timestamp: startedAt, tags: ["threat-city", refresh], metadata: { agents: beats.length } } },
  ];
  const spanOf = new Map<string, string>();
  for (const b of beats) {
    const id = uid();
    spanOf.set(b.agent, id);
    batch.push({
      id: uid(), type: "span-create", timestamp: ts,
      body: { id, traceId, name: b.agent, startTime: b.started_at, endTime: b.finished_at, metadata: { items: b.items, errors: b.errors }, level: b.errors ? "ERROR" : "DEFAULT", statusMessage: b.note ?? undefined },
    });
    batch.push({ id: uid(), type: "score-create", timestamp: ts, body: { id: uid(), traceId, observationId: id, name: "clean_run", value: b.errors ? 0 : 1, dataType: "NUMERIC" } });
  }
  for (const s of scores)
    batch.push({ id: uid(), type: "score-create", timestamp: ts, body: { id: uid(), traceId, observationId: s.agent ? spanOf.get(s.agent) : undefined, name: s.name, value: Math.round(s.value * 1000) / 1000, comment: s.comment, dataType: "NUMERIC" } });
  for (const g of gens)
    batch.push({
      id: uid(), type: "generation-create", timestamp: ts,
      body: { id: uid(), traceId, name: g.name, model: g.model, startTime: g.startTime, endTime: g.endTime, input: g.input, output: g.output, usage: { input: g.units, unit: g.unit, ...(g.costUsd != null ? { totalCost: g.costUsd } : {}) } },
    });
  return { traceId, batch };
}

/** Send one refresh to Langfuse. Returns what happened; never throws. */
export async function sendTrace(env: (k: string) => string | undefined, refresh: string, startedAt: string, finishedAt: string, beats: TraceBeat[], scores: TraceScore[] = [], gens: TraceGeneration[] = []): Promise<TraceResult> {
  const cfg = langfuseConfig(env);
  if (!cfg) return { sent: false, reason: "no Langfuse keys set" };
  try {
    const { batch } = traceBatch(refresh, startedAt, finishedAt, beats, scores, gens);
    const r = await fetch(`${cfg.host}/api/public/ingestion`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${btoa(`${cfg.pub}:${cfg.sec}`)}` },
      body: JSON.stringify({ batch }),
      signal: AbortSignal.timeout(10000),
    });
    const text = await r.text();
    let rejected = 0, first: string | undefined;
    try {
      // Langfuse answers 207 with a list of the events it rejected, if any.
      const j = JSON.parse(text);
      rejected = Array.isArray(j?.errors) ? j.errors.length : 0;
      first = j?.errors?.[0] ? String(j.errors[0].message ?? j.errors[0].error ?? "").slice(0, 160) : undefined;
    } catch { /* not JSON */ }
    const ok = (r.ok || r.status === 207) && rejected === 0;
    return { sent: ok, status: r.status, events: batch.length, ...(rejected ? { rejected } : {}), ...(ok ? {} : { reason: first ?? text.slice(0, 160) }) };
  } catch (e) {
    return { sent: false, reason: (e instanceof Error ? e.message : String(e)).slice(0, 160) };
  }
}
