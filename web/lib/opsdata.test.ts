import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { freshness } from "./opsdata";
import { trackIncidents, type Incident } from "./incidents";

const now = new Date("2026-12-17T12:00:00Z");

describe("freshness guard", () => {
  it("flags live files and agents over an hour old, lists retired files without flagging, folds old names", () => {
    const f = freshness(
      [{ name: "soc.json", updated_at: "2026-12-17T11:50:00Z" }, { name: "desk.json", updated_at: "2026-12-16T13:11:00Z" }, { name: "writeups.json", updated_at: "2026-12-14T00:00:00Z" }],
      [{ agent: "Tolk", refresh: "attack-refresh", last: "2026-12-16T13:07:00Z" }, { agent: "Pieter", refresh: "attack-refresh", last: "2026-12-17T11:52:00Z" }, { agent: "Mandla", refresh: "attack-refresh", last: "2026-12-17T09:00:00Z" }],
      { Tolk: "Pieter" }, now);
    expect(f.files.find((x) => x.name === "desk.json")?.ok).toBe(false);
    expect(f.files.find((x) => x.name === "writeups.json")?.retired).toBe(true);
    expect(f.agents.find((a) => a.agent === "Pieter")?.ok).toBe(true);
    expect(f.agents.some((a) => a.agent === "Tolk")).toBe(false);
    expect(f.agents.find((a) => a.agent === "Mandla")?.ok).toBe(false);
  });
});

describe("running incidents", () => {
  const transnet: Incident = { id: "RI-20261206-001", title: "Transnet port terminals cyberattack", org: "Transnet", severity: "critical", state: "Open", opened_at: "2026-12-06T00:00:00Z", last_update_at: "2026-12-11T00:00:00Z", summary: "s", match: ["\\btransnet\\b", "cyber|malware|port"], updates: [] };
  it("adds a new report to an open incident once", () => {
    const item = { title: "Transnet malware probe finds entry point", outlet: "ITWeb", url: "https://x.example/1", published: "2026-12-17T08:00:00Z", sa: true, sa_confidence: "certain" };
    const a = trackIncidents([transnet], [item, item], now);
    expect(a.added).toBe(1);
    expect(a.incidents[0].last_update_at).toBe(item.published);
  });
  it("opens one when two outlets report an attack on the same SA organisation, and closes after 14 quiet days", () => {
    const items = ["News24", "TechCentral"].map((o, i) => ({ title: "Telkom hit by ransomware attack", outlet: o, url: `https://x.example/${i}`, published: "2026-12-17T07:00:00Z", sa: true, sa_confidence: "certain" }));
    const a = trackIncidents([{ ...transnet, last_update_at: "2026-11-30T00:00:00Z" }], items, now);
    expect(a.opened).toBe(1);
    expect(a.incidents.find((i) => i.org === "Telkom")?.state).toBe("Open");
    expect(a.closed).toBe(1);
  });
  it("is the same file in the desk refresh", () => {
    expect(readFileSync(join(__dirname, "..", "..", "supabase", "functions", "desk-refresh", "incidents.ts"), "utf8")).toBe(readFileSync(join(__dirname, "incidents.ts"), "utf8"));
    expect(readFileSync(join(__dirname, "..", "..", "supabase", "functions", "agent-supervisor", "opsdata.ts"), "utf8")).toBe(readFileSync(join(__dirname, "opsdata.ts"), "utf8"));
  });
});
