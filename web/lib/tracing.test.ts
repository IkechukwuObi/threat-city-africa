import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { langfuseConfig, sendTrace, traceBatch } from "./tracing";

const beat = (agent: string, errors = 0) => ({ agent, started_at: "2026-12-16T21:00:00Z", finished_at: "2026-12-16T21:00:04Z", items: 3, errors, note: null });

describe("Langfuse tracing", () => {
  it("does nothing without keys", async () => {
    expect(langfuseConfig(() => undefined)).toBeNull();
    expect(await sendTrace(() => undefined, "attack-refresh", "a", "b", [beat("Mandla")])).toEqual({ sent: false, reason: "no Langfuse keys set" });
  });
  it("builds one trace, a span and a clean_run score per agent, and extra scores on the agent's span", () => {
    const { traceId, otel, batch } = traceBatch("attack-refresh", "2026-12-16T21:00:00Z", "2026-12-16T21:00:09Z", [beat("Mandla"), beat("Bongani", 1)], [{ name: "buza_pass_rate", value: 0.97, agent: "Mandla" }]);
    const spans = otel.resourceSpans[0].scopeSpans[0].spans;
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(spans).toHaveLength(3);
    const [root, buza, khaya] = spans;
    expect(root.attributes.find((a) => a.key === "langfuse.trace.name")?.value.stringValue).toBe("attack-refresh");
    expect(buza.parentSpanId).toBe(root.spanId);
    expect(spans.every((s) => s.traceId === traceId)).toBe(true);
    expect(khaya.attributes.find((a) => a.key === "langfuse.observation.level")?.value.stringValue).toBe("ERROR");
    expect(root.startTimeUnixNano).toBe(`${Date.parse("2026-12-16T21:00:00Z")}000000`);
    expect(batch.every((b) => b.type === "score-create")).toBe(true);
    const pass = batch.find((b) => (b.body as { name?: string }).name === "buza_pass_rate") as { body: { observationId: string; traceId: string } };
    expect(pass.body.observationId).toBe(buza.spanId);
    expect(pass.body.traceId).toBe(traceId);
  });
  it("is the same file in every Supabase function", () => {
    const here = readFileSync(join(__dirname, "tracing.ts"), "utf8");
    for (const fn of ["attack-refresh", "desk-refresh", "voice-render", "agent-supervisor"])
      expect(readFileSync(join(__dirname, "..", "..", "supabase", "functions", fn, "tracing.ts"), "utf8")).toBe(here);
  });
});
