import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buzaTally, caseBrief, deskCounts, checkDesk, finishDesk, healthCases, socLead, vagueStep } from "./consistency";

const now = new Date("2026-12-16T11:52:00Z");
const kev = {
  id: "kev-cve-2026-142119", kind: "exploited", severity: "high", score: 84, cve: "CVE-2026-142119",
  title: "ONLYOFFICE Workspace under active exploitation",
  detail: "CVE-2026-142119: a flaw. CISA added it on 2026-12-15 and set 2027-01-05 as the remediation deadline for US federal agencies.",
  checks: { by: "Mandla", verdict: "pass", passed: 3, total: 3, sources: [] },
};
const wave = {
  id: "wave-cn-mail-abuse", kind: "wave", severity: "medium", score: 62, metric: 1340, country: "China", category: "Mail abuse",
  title: "Mail server abuse: listed addresses in China", analysis: { za_sources: 4 },
  checks: { by: "Mandla", verdict: "capped", passed: 2, total: 3, sources: [] },
};
const home = { id: "home-za", kind: "home", severity: "medium", score: 70, metric: 107, region: "Gauteng", checks: { verdict: "pass", passed: 3, total: 3 } };
const kase = (over: Record<string, unknown> = {}) => ({
  id: "TC-20261216-006", event_id: kev.id, title: kev.title, severity: "high", score: 84, state: "Triaged", opened_at: "2026-12-16T11:45:00Z",
  playbook: { steps: ["Upgrade ONLYOFFICE Workspace to a fixed release: NVD lists versions before 9.2.1 as affected (CVE-2026-142119)."] }, thread: [], ...over,
});
const mediumCase = { id: "TC-20261212-001", event_id: wave.id, title: wave.title, severity: "medium", score: 62, state: "Monitoring", opened_at: "2026-12-12T11:13:00Z", thread: [] };

function deskOf(cases: Record<string, unknown>[], events = [kev, wave, home]) {
  const soc: Record<string, unknown> = { cases: structuredClone(cases), counts: {} };
  const evs = { events, headline: [kev.id, wave.id] };
  finishDesk(soc, evs, { totals: { za_sources: 107 } }, {}, now);
  return { soc, evs };
}

describe("case brief", () => {
  it("leads with what is happening, then the case status and score, then the next step", () => {
    const b = caseBrief(kase(), kev, now);
    expect(b.startsWith("ONLYOFFICE Workspace is under active exploitation: CISA confirmed attacks on CVE-2026-142119 and added it to its catalogue yesterday.")).toBe(true);
    expect(b).toContain("Case TC-20261216-006 is open at triaged, scored 84, high.");
    expect(b).toContain("Advisory: Upgrade ONLYOFFICE Workspace to a fixed release: NVD lists versions before 9.2.1 as affected (CVE-2026-142119).");
  });
  it("uses only the finding's own numbers and names the South African angle", () => {
    const b = caseBrief(mediumCase, wave, now);
    expect(b).toContain("about 1,300 addresses in China are on public blocklists for mail server abuse");
    expect(b).toContain("4 South African addresses show the same behaviour");
  });
  it("marks a critical case as urgent", () => {
    expect(caseBrief(kase({ severity: "critical" }), { ...kev, severity: "critical" }, now).startsWith("Urgent. ")).toBe(true);
  });
});

describe("SOC Lead line", () => {
  it("speaks about the open high case", () => {
    const lead = socLead([kase(), mediumCase], [kev, wave], now)!;
    expect(lead.case_id).toBe("TC-20261216-006");
    expect(lead.text.startsWith("One critical or high case is open.")).toBe(true);
  });
  it("is quiet with no critical or high case open", () => {
    expect(socLead([mediumCase, kase({ state: "Closed" })], [kev, wave], now)).toBeNull();
  });
});

describe("consistency check", () => {
  it("passes when every line is built from the data", () => {
    const { soc } = deskOf([kase(), mediumCase]);
    const c = soc.consistency as ReturnType<typeof checkDesk>;
    expect(c.checks.filter((x) => !x.ok)).toEqual([]);
    expect(c.ok).toBe(true);
  });

  it("catches the bug Ike saw: high cases open while the SOC Lead says nothing", () => {
    const { soc, evs } = deskOf([kase(), mediumCase]);
    const r = checkDesk({ soc: { ...soc, lead: null }, events: evs, now });
    expect(r.ok).toBe(false);
    expect(r.checks.find((x) => x.id === "lead")!.detail).toContain("TC-20261216-006");
  });

  it("catches a SOC Lead speaking when nothing urgent is open", () => {
    const { soc, evs } = deskOf([mediumCase]);
    const r = checkDesk({ soc: { ...soc, lead: { case_id: "TC-1", severity: "high", count: 1, text: "x" } }, events: evs, now });
    expect(r.checks.find((x) => x.id === "lead")!.ok).toBe(false);
  });

  it("catches a handover or count that disagrees with the queue", () => {
    const { soc, evs } = deskOf([kase(), mediumCase]);
    const r = checkDesk({ soc: { ...soc, counts: { open: 5 }, handover: { text: "Day shift handover from Zanele. 9 open: 1 at L1" } }, events: evs, now });
    expect(r.checks.find((x) => x.id === "open-count")!.ok).toBe(false);
    expect(r.checks.find((x) => x.id === "handover")!.ok).toBe(false);
  });

  it("catches a brief whose score or severity differs from its case", () => {
    const { soc, evs } = deskOf([kase(), mediumCase]);
    const cases = soc.cases as { score: number }[];
    cases[0].score = 90;
    expect(checkDesk({ soc, events: evs, now }).checks.find((x) => x.id === "briefs")!.ok).toBe(false);
  });

  it("catches Mandla's tile stuck on an old tally", () => {
    const { soc, evs } = deskOf([kase(), mediumCase]);
    const r = checkDesk({ soc: { ...soc, false_positives: { this_refresh: { checked: 20, held_or_capped: 0 } } }, events: evs, now });
    expect(r.checks.find((x) => x.id === "buza")!.ok).toBe(false);
  });

  it("catches a headline that points at nothing, and a stale panel", () => {
    const { soc } = deskOf([kase(), mediumCase]);
    const r = checkDesk({ soc, events: { events: [kev, wave, home], headline: ["gone"] }, ages: { News: "2026-12-16T10:00:00Z", Attack: "2026-12-16T11:45:00Z" }, now });
    expect(r.checks.find((x) => x.id === "headline")!.ok).toBe(false);
    expect(r.checks.find((x) => x.id === "fresh:News")!.ok).toBe(false);
    expect(r.checks.find((x) => x.id === "fresh:Attack")!.ok).toBe(true);
  });

  it("holds a failing line back, and Tumelo opens then closes a health case", () => {
    const { soc, evs } = deskOf([kase(), mediumCase]);
    const bad = checkDesk({ soc: { ...soc, lead: null }, events: evs, now });
    const s1 = healthCases({ cases: [], seq: {} }, bad, now);
    expect(s1.cases).toHaveLength(1);
    expect(s1.cases[0]).toMatchObject({ id: "HC-20261216-001", key: "consistency:lead", state: "Open" });
    const good = checkDesk({ soc, events: evs, now });
    const s2 = healthCases(s1, good, now);
    expect(s2.cases[0].state).toBe("Closed");
  });
});

describe("advisory verifier", () => {
  it("rejects vague or internal steps and keeps specific ones", () => {
    expect(vagueStep("Check the asset inventory for the product and version.")).toContain("vague");
    expect(vagueStep("Hunt for signs of compromise on any exposed system.")).toContain("names no");
    expect(vagueStep("Take appropriate action as needed.")).not.toBeNull();
    expect(vagueStep("Set PasswordAuthentication no in sshd_config, use SSH keys, and allow port 22 only from your management addresses.")).toBeNull();
    expect(vagueStep("Finish by 2027-01-05, CISA's deadline for US federal agencies; treat it as the latest date.")).toBeNull();
  });
  it("flags a case with a vague step, and finishDesk holds the step back", () => {
    const { soc, evs } = deskOf([kase({ playbook: { steps: ["Check the asset inventory for the product and version.", "Upgrade to 9.2.1 (CVE-2026-142119)."] } }), mediumCase]);
    const cases = soc.cases as { playbook: { steps: string[] } }[];
    expect(cases[0].playbook.steps).toEqual(["Upgrade to 9.2.1 (CVE-2026-142119)."]);
    expect((soc.consistency as ReturnType<typeof checkDesk>).checks.find((x) => x.id === "advisories")!.ok).toBe(true);
    cases[0].playbook.steps.push("Stay vigilant and follow best practices.");
    expect(checkDesk({ soc, events: evs, now }).checks.find((x) => x.id === "advisories")!.ok).toBe(false);
  });
});

describe("Mandla tally", () => {
  it("counts individual checks, not just findings", () => {
    expect(buzaTally([kev, wave, home])).toEqual({ findings: 3, checks: 9, passed: 8, held_or_capped: 1 });
  });
});

describe("shared copy", () => {
  it("the Supabase refreshes run exactly this file", () => {
    const here = readFileSync(join(__dirname, "consistency.ts"), "utf8");
    for (const fn of ["attack-refresh", "desk-refresh"]) {
      expect(readFileSync(join(__dirname, "..", "..", "supabase", "functions", fn, "consistency.ts"), "utf8")).toBe(here);
    }
  });
});

describe("fraud and corruption lane", () => {
  it("keeps fraud and corruption cases out of the cyber counts", () => {
    const cases = [
      { id: "TC-1", state: "Triaged", severity: "high" },
      { id: "TC-2", state: "Triaged", severity: "medium", lane: "fraud" },
      { id: "TC-3", state: "Closed", severity: "medium" },
    ];
    const n = deskCounts(cases, []);
    expect(n.open).toBe(1);
    expect(n.high).toBe(1);
    expect(n.medium).toBe(0);
  });
});
