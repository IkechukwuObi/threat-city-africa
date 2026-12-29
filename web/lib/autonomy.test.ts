import { describe, expect, it } from "vitest";
import { lowRisk } from "./autonomy";

const waiting = { needs: "human", status: "waiting" };
const pass = { verdict: "pass", passed: 3, total: 3 };

describe("gap one: agents decide low-risk cases", () => {
  it("lets agents approve a medium blocklist case once Mandla's checks pass", () => {
    expect(lowRisk({ approval: waiting }, { id: "wave-us-web-attack", kind: "wave", severity: "medium", iso2: "US", checks: pass })).toHaveLength(4);
  });
  it("lets agents approve a medium patch case", () => {
    expect(lowRisk({ approval: waiting }, { id: "kev-cve-2026-156442", kind: "exploited", severity: "medium", checks: pass })?.[1]).toMatch(/patch/);
  });
  it("keeps high and critical cases with Martin", () => {
    expect(lowRisk({ approval: waiting }, { id: "kev-cve-2026-155261", kind: "exploited", severity: "high", checks: pass })).toBeNull();
    expect(lowRisk({ approval: waiting }, { id: "wave-ru-web-attack", severity: "critical", checks: pass })).toBeNull();
  });
  it("keeps anything Mandla held back or capped", () => {
    expect(lowRisk({ approval: waiting }, { id: "wave-us-ssh", severity: "medium", checks: { verdict: "capped", passed: 2, total: 3 } })).toBeNull();
    expect(lowRisk({ approval: waiting }, { id: "wave-us-ssh", severity: "medium" })).toBeNull();
  });
  it("keeps South African cases and cases naming a company", () => {
    expect(lowRisk({ approval: waiting }, { id: "home-za", severity: "medium", iso2: "ZA", checks: pass })).toBeNull();
    expect(lowRisk({ approval: waiting }, { id: "wave-za-x", severity: "medium", region: "Gauteng", checks: pass })).toBeNull();
    expect(lowRisk({ approval: waiting }, { id: "breach-1", kind: "breach", severity: "medium", organisation: "A bank", checks: pass })).toBeNull();
  });
  it("never overrides Martin: undone, decided or not waiting stays with him", () => {
    expect(lowRisk({ approval: { ...waiting, undone: true } }, { id: "wave-us", severity: "medium", checks: pass })).toBeNull();
    expect(lowRisk({ approval: { needs: "human", status: "sent back" } }, { id: "wave-us", severity: "medium", checks: pass })).toBeNull();
    expect(lowRisk({ approval: null }, { id: "wave-us", severity: "medium", checks: pass })).toBeNull();
  });
});

describe("the live queue on 29 Dec 2026", () => {
  // The six cases waiting on Martin at 14:00 SAST, with the findings and Mandla's checks as they stood.
  const pass3 = { verdict: "pass", passed: 3, total: 3 };
  const queue = [
    { id: "kev-cve-2026-155261", kind: "exploited", severity: "high", checks: pass3 },
    { id: "wave-us-web-attack", kind: "wave", severity: "medium", iso2: "US", checks: pass3 },
    { id: "subnet-us", kind: "network", severity: "medium", iso2: "US", checks: pass3 },
    { id: "wave-ru-web-attack", kind: "wave", severity: "medium", iso2: "RU", checks: pass3 },
    { id: "kev-cve-2026-156442", kind: "exploited", severity: "medium", checks: pass3 },
    { id: "kev-cve-2026-125615", kind: "exploited", severity: "medium", checks: pass3 },
  ];
  it("lets agents decide 5 of the 6, and keeps the high Rocket Terminal Emulator case with Martin", () => {
    const decided = queue.filter((e) => lowRisk({ approval: { needs: "human", status: "waiting" } }, e));
    expect(decided).toHaveLength(5);
    expect(decided.map((e) => e.id)).not.toContain("kev-cve-2026-155261");
  });
});
