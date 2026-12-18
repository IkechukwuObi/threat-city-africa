/**
 * Langfuse tracing for the agents. Each refresh becomes one trace (sent as OpenTelemetry spans); each agent's work in it is a span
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
    for (const path of [`/api/public/v2/observations?limit=${Math.min(limit * 10, 100)}`, `/api/public/v2/traces?limit=${limit}`, `/api/public/traces?limit=${limit}`, `/api/public/observations?limit=${limit}`]) {
      r = await fetch(`${cfg.host}${path}`, { headers: { Authorization: `Basic ${btoa(`${cfg.pub}:${cfg.sec}`)}` }, signal: AbortSignal.timeout(10000) });
      tried.push(`${path.split("?")[0]} ${r.status}`);
      if (r.ok) break;
    }
    if (!r || !r.ok) return { ok: false, reason: `Langfuse answered ${tried.join(", ")}` };
    const j = await r.json();
    const rows = (j?.data ?? []) as { name?: string; timestamp?: string; startTime?: string; traceName?: string; traceId?: string; parentObservationId?: string | null }[];
    // The observations list has one row per span: keep the top span of each trace.
    const seen = new Set<string>();
    const data = rows.filter((t) => !t.parentObservationId && !(t.traceId && seen.has(t.traceId)) && (t.traceId ? seen.add(t.traceId) : true));
    return { ok: true, count: data.length, names: data.map((t) => ({ name: String(t.traceName ?? t.name ?? ""), at: String(t.timestamp ?? t.startTime ?? "") })) };
  } catch (e) {
    return { ok: false, reason: (e instanceof Error ? e.message : String(e)).slice(0, 160) };
  }
}

/** Which Langfuse project the keys write to (name and id only), so it is clear where to look. */
export async function langfuseProject(env: (k: string) => string | undefined): Promise<{ id: string; name: string } | null> {
  const cfg = langfuseConfig(env);
  if (!cfg) return null;
  try {
    const r = await fetch(`${cfg.host}/api/public/projects`, { headers: { Authorization: `Basic ${btoa(`${cfg.pub}:${cfg.sec}`)}` }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return null;
    const p = (await r.json())?.data?.[0];
    return p?.id ? { id: String(p.id), name: String(p.name ?? "") } : null;
  } catch {
    return null;
  }
}

export function langfuseConfig(env: (k: string) => string | undefined) {
  const pub = env("LANGFUSE_PUBLIC_KEY"), sec = env("LANGFUSE_SECRET_KEY");
  const host = (env("LANGFUSE_HOST") ?? env("LANGFUSE_BASE_URL") ?? "https://cloud.langfuse.com").replace(/\/+$/, "");
  return pub && sec && /^https:\/\//.test(host) ? { pub, sec, host } : null;
}

const hex = (bytes: number) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
const nanos = (iso: string) => { const ms = Date.parse(iso); return `${Number.isFinite(ms) ? ms : Date.now()}000000`; };
type Attr = { key: string; value: { stringValue?: string; intValue?: string; doubleValue?: number; arrayValue?: { values: { stringValue: string }[] } } };
const str = (key: string, v: string): Attr => ({ key, value: { stringValue: v } });
const num = (key: string, v: number): Attr => (Number.isInteger(v) ? { key, value: { intValue: String(v) } } : { key, value: { doubleValue: v } });

/**
 * One refresh as OpenTelemetry spans (Langfuse retired its old trace and span events in Nov 2026;
 * spans now go to its OTLP endpoint) plus the scores, which still go to the ingestion API.
 * Pure, so it can be tested.
 */
export function traceBatch(refresh: string, startedAt: string, finishedAt: string, beats: TraceBeat[], scores: TraceScore[] = [], gens: TraceGeneration[] = []) {
  const traceId = hex(16), rootId = hex(8);
  const span = (spanId: string, name: string, start: string, end: string, attributes: Attr[], parentSpanId?: string, error = false) => ({
    traceId, spanId, ...(parentSpanId ? { parentSpanId } : {}), name, kind: 1,
    startTimeUnixNano: nanos(start), endTimeUnixNano: nanos(end), attributes, status: { code: error ? 2 : 1 },
  });
  const spans = [span(rootId, refresh, startedAt, finishedAt, [
    str("langfuse.trace.name", refresh),
    { key: "langfuse.trace.tags", value: { arrayValue: { values: [{ stringValue: "threat-city" }, { stringValue: refresh }] } } },
    num("langfuse.trace.metadata.agents", beats.length),
  ])];
  const spanOf = new Map<string, string>();
  for (const b of beats) {
    const id = hex(8);
    spanOf.set(b.agent, id);
    spans.push(span(id, b.agent, b.started_at, b.finished_at, [
      str("langfuse.observation.type", "agent"),
      num("langfuse.observation.metadata.items", b.items),
      num("langfuse.observation.metadata.errors", b.errors),
      str("langfuse.observation.level", b.errors ? "ERROR" : "DEFAULT"),
      ...(b.note ? [str("langfuse.observation.status_message", b.note)] : []),
    ], rootId, b.errors > 0));
  }
  for (const g of gens)
    spans.push(span(hex(8), g.name, g.startTime, g.endTime, [
      str("langfuse.observation.type", "generation"),
      str("langfuse.observation.model.name", g.model),
      str("langfuse.observation.usage_details", JSON.stringify({ input: g.units })),
      ...(g.costUsd != null ? [str("langfuse.observation.cost_details", JSON.stringify({ total: g.costUsd }))] : []),
      ...(g.input ? [str("langfuse.observation.input", g.input)] : []),
      ...(g.output ? [str("langfuse.observation.output", g.output)] : []),
      str("langfuse.observation.metadata.unit", g.unit),
    ], rootId));
  const otel = { resourceSpans: [{ resource: { attributes: [str("service.name", "threat-city")] }, scopeSpans: [{ scope: { name: "threat-city-pipeline" }, spans }] }] };
  const ts = finishedAt;
  const batch: Record<string, unknown>[] = [];
  const score = (name: string, value: number, observationId?: string, comment?: string) =>
    batch.push({ id: crypto.randomUUID(), type: "score-create", timestamp: ts, body: { id: crypto.randomUUID(), traceId, ...(observationId ? { observationId } : {}), name, value: Math.round(value * 1000) / 1000, ...(comment ? { comment } : {}), dataType: "NUMERIC" } });
  for (const b of beats) score("clean_run", b.errors ? 0 : 1, spanOf.get(b.agent));
  for (const s of scores) score(s.name, s.value, s.agent ? spanOf.get(s.agent) : undefined, s.comment);
  return { traceId, otel, batch };
}

/** Send one refresh to Langfuse. Returns what happened; never throws. */
export async function sendTrace(env: (k: string) => string | undefined, refresh: string, startedAt: string, finishedAt: string, beats: TraceBeat[], scores: TraceScore[] = [], gens: TraceGeneration[] = []): Promise<TraceResult> {
  const cfg = langfuseConfig(env);
  if (!cfg) return { sent: false, reason: "no Langfuse keys set" };
  const auth = `Basic ${btoa(`${cfg.pub}:${cfg.sec}`)}`;
  try {
    const { otel, batch } = traceBatch(refresh, startedAt, finishedAt, beats, scores, gens);
    const spans = otel.resourceSpans[0].scopeSpans[0].spans.length;
    const o = await fetch(`${cfg.host}/api/public/otel/v1/traces`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: auth, "x-langfuse-ingestion-version": "4" },
      body: JSON.stringify(otel),
      signal: AbortSignal.timeout(10000),
    });
    const otext = await o.text();
    if (!o.ok) return { sent: false, status: o.status, events: spans, reason: `spans: ${otext.slice(0, 150)}` };
    const r = await fetch(`${cfg.host}/api/public/ingestion`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: auth },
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
    return { sent: ok, status: r.status, events: spans + batch.length, ...(rejected ? { rejected } : {}), ...(ok ? {} : { reason: `scores: ${first ?? text.slice(0, 150)}` }) };
  } catch (e) {
    return { sent: false, reason: (e instanceof Error ? e.message : String(e)).slice(0, 160) };
  }
}
