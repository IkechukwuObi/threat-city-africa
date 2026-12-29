import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentCases, beatsFor, guideLines, PLAN, supervise, type Beat } from "./agents";
import { GUIDE, PAGES, TOUR_LINES, WELCOME, WELCOME_CLOSE, EXPLAINED_LINES } from "./guide";

const now = new Date("2026-12-16T12:34:00Z");
const ago = (m: number) => new Date(+now - m * 6e4).toISOString();
const all = (minutes: number, items = 10): Beat[] =>
  PLAN.filter((p) => p.refresh !== "agent-supervisor").map((p) => ({ agent: p.agent, refresh: p.refresh, started_at: ago(minutes + 1), finished_at: ago(minutes), items, errors: 0 }));

describe("heartbeats", () => {
  it("writes one row per agent on a refresh, and flags an agent with no count", () => {
    const b = beatsFor("desk-refresh", ago(1), ago(0), { Lerato: { items: 108 }, Zanele: { items: 4 }, Sarah: { items: 10 } });
    expect(b.map((x) => x.agent)).toEqual(["Lerato", "Zanele", "Sarah", "Tumelo"]);
    expect(b.find((x) => x.agent === "Tumelo")).toMatchObject({ items: 0, errors: 1, note: "no count reported" });
  });
});

describe("supervisor", () => {
  it("is happy when every agent ran in the last refresh", () => {
    const s = supervise(all(5), now);
    expect(s.ok).toBe(true);
    expect(s.summary).toBe(`All ${s.agents_total} agents ran on schedule in the last 35 minutes.`);
  });

  it("catches a refresh that stopped: its agents go late, with the failure note", () => {
    const runs = all(5).filter((r) => r.refresh !== "attack-refresh").concat(all(50).filter((r) => r.refresh === "attack-refresh"));
    runs.push({ agent: "attack-refresh", refresh: "attack-refresh", started_at: ago(21), finished_at: ago(20), items: 0, errors: 1, note: "no attack list answered" });
    const s = supervise(runs, now);
    const vuna = s.agents.find((a) => a.agent === "Sipho")!;
    expect(vuna.status).toBe("late");
    expect(vuna.note).toContain("missed 2 runs");
    expect(vuna.note).toContain("no attack list answered");
    expect(s.agents.find((a) => a.agent === "Lerato")!.status).toBe("on schedule");
  });

  it("catches an agent that never ran, one that produced nothing, and one with errors", () => {
    const runs = all(5).filter((r) => r.agent !== "Pieter");
    runs.find((r) => r.agent === "Kagiso")!.items = 0;
    runs.find((r) => r.agent === "Lerato")!.errors = 2;
    const s = supervise(runs, now);
    expect(s.agents.find((a) => a.agent === "Pieter")!.status).toBe("never ran");
    expect(s.agents.find((a) => a.agent === "Kagiso")!.status).toBe("produced nothing");
    expect(s.agents.find((a) => a.agent === "Lerato")!.status).toBe("errors");
    expect(s.ok).toBe(false);
  });

  it("lets an agent whose work can be empty report zero", () => {
    const runs = all(5);
    runs.find((r) => r.agent === "Johan")!.items = 0;
    expect(supervise(runs, now).agents.find((a) => a.agent === "Johan")!.status).toBe("on schedule");
  });

  it("opens a health case for Tumelo, then closes it when the agent is back", () => {
    const bad = supervise(all(5).filter((r) => r.agent !== "Pieter"), now);
    const s1 = agentCases({ groups: [1], cases: [], seq: {} }, bad, now);
    expect(s1.cases[0]).toMatchObject({ key: "agent:Pieter:attack-refresh", state: "Open", severity: "high" });
    const s2 = agentCases(s1, supervise(all(5), now), now);
    expect(s2.cases[0].state).toBe("Closed");
  });
});

describe("guide lines for the voice step", () => {
  it("reads every guide line from the source, exactly as the site speaks it", () => {
    const src = readFileSync(join(__dirname, "guide.ts"), "utf8");
    expect(guideLines(src)).toEqual([...GUIDE.flatMap((g) => (g.brief ? [g.text, g.brief] : [g.text])), ...TOUR_LINES.map((t) => t.text), WELCOME.text, WELCOME_CLOSE.text, ...PAGES.map((p) => p.text), ...EXPLAINED_LINES.map((l) => l.text)]);
  });
});

describe("shared copy", () => {
  it("the Supabase functions run exactly this file", () => {
    const here = readFileSync(join(__dirname, "agents.ts"), "utf8");
    for (const fn of ["attack-refresh", "desk-refresh", "agent-supervisor", "voice-render"]) {
      expect(readFileSync(join(__dirname, "..", "..", "supabase", "functions", fn, "agents.ts"), "utf8")).toBe(here);
    }
  });
});

import { introStory as _introStory } from "./voices";
describe("the intro's top story is a cyber story", () => {
  it("skips a murder trial that mentions fraud", () => {
    const now = Date.parse("2026-12-23T14:00:00Z");
    const news = { items: [
      { title: "Killer of secret lover loses bid to appeal life sentence, fraud conviction", outlet: "News24", published: "2026-12-23T13:30:00Z", sa: true },
      { title: "Ramaphosa appoints Lebogang Stroom to head InfoReg", outlet: "ITWeb", published: "2026-12-23T11:00:00Z", sa: true },
    ] };
    expect(_introStory({ cases: [] }, news, now)).toBe("Today's top story, from ITWeb: Ramaphosa appoints Lebogang Stroom to head InfoReg.");
  });
});
