import { describe, expect, it } from "vitest";
import { collapseRepeats } from "./conversation";

describe("a case log that repeats itself", () => {
  it("shows each line once, at its latest place, with how often it was said", () => {
    const log = [
      { at: "2026-12-25T18:30:00Z", agent: "Johan", text: "I recommended a response." },
      { at: "2026-12-25T18:30:00Z", agent: "Thandi", text: "Pre-approved." },
      { at: "2026-12-25T19:15:00Z", agent: "Johan", text: "Recommendation withdrawn." },
      { at: "2026-12-25T19:30:00Z", agent: "Johan", text: "I recommended a response." },
      { at: "2026-12-25T19:30:00Z", agent: "Thandi", text: "Pre-approved." },
    ];
    const out = collapseRepeats(log);
    expect(out.map((e) => e.text)).toEqual(["Recommendation withdrawn.", "I recommended a response.", "Pre-approved."]);
    expect(out[1].times).toBe(2);
    expect(out[1].since).toBe("2026-12-25T18:30:00Z");
    expect(out[0].times).toBeUndefined();
  });
});
