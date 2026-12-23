import { describe, expect, it } from "vitest";
import { handOffs } from "./narrate";

describe("agents name each other", () => {
  const cues = [
    { agent: "Thandi", text: "A breach report close to home." },
    { agent: "Kagiso", text: "It scores 70." },
    { agent: "Lerato", text: "MyBroadband has it." },
    { agent: "Zanele", text: "It's open." },
    { agent: "Johan", text: "Change your password." },
    { agent: "Thandi", text: "For the business: check your suppliers." },
  ];
  it("some cases get hand-offs, at most two, and never a self address", () => {
    let withAny = 0;
    for (let i = 0; i < 60; i++) {
      const out = handOffs(cues, `CASE-${i}`);
      const named = out.filter((x, j) => x.text !== cues[j].text).length;
      expect(named).toBeLessThanOrEqual(2);
      if (named) withAny++;
      for (const x of out) expect(x.text).not.toMatch(new RegExp(`\\b${x.agent}\\b`));
    }
    expect(withAny).toBeGreaterThan(20);
  });
});
