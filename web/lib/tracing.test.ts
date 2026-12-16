import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { langfuseConfig, sendTrace, traceBatch } from "./tracing";

const beat = (agent: string, errors = 0) => ({ agent, started_at: "2026-12-16T21:00:00Z", finished_at: "2026-12-16T21:00:04Z", items: 3, errors, note: null });

describe("Langfuse tracing", () => {
  it("does nothing without keys", async () => {
    expect(langfuseConfig(() => undefined)).toBeNull();
    expect(await sendTrace(() => undefined, "attack-refresh", "a", "b", [beat("Buza")])).toEqual({ sent: false, reason: "no Langfuse keys set" });
  });
  it("builds one trace, a span and a clean_run score per agent, and extra scores on the agent's span", () => {
    const { traceId, batch } = traceBatch("attack-refresh", "s", "f", [beat("Buza"), beat("Khaya", 1)], [{ name: "buza_pass_rate", value: 0.97, agent: "Buza" }]);
    expect(batch.filter((b) => b.type === "trace-create")).toHaveLength(1);
    const spans = batch.filter((b) => b.type === "span-create") as { body: { id: string; traceId: string; level: string } }[];
    expect(spans).toHaveLength(2);
    expect(spans.every((s) => s.body.traceId === traceId)).toBe(true);
    expect(spans[1].body.level).toBe("ERROR");
    const pass = batch.find((b) => (b.body as { name?: string }).name === "buza_pass_rate") as { body: { observationId: string } };
    expect(pass.body.observationId).toBe(spans[0].body.id);
  });
  it("is the same file in every Supabase function", () => {
    const here = readFileSync(join(__dirname, "tracing.ts"), "utf8");
    for (const fn of ["attack-refresh", "desk-refresh", "voice-render", "agent-supervisor"])
      expect(readFileSync(join(__dirname, "..", "..", "supabase", "functions", fn, "tracing.ts"), "utf8")).toBe(here);
  });
});
