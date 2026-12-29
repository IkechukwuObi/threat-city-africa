import { describe, expect, it } from "vitest";
import { isBreakingFinding, isBreakingHeadline } from "./headlines";

const now = Date.parse("2026-12-19T20:00:00Z");
describe("breaking news strip", () => {
  it("shows a South African story from the last six hours", () => {
    expect(isBreakingHeadline({ sa: true, published: "2026-12-19T17:00:00Z" }, now)).toBe(true);
  });
  it("leaves out older, undated and non South African stories", () => {
    expect(isBreakingHeadline({ sa: true, published: "2026-12-19T10:00:00Z" }, now)).toBe(false);
    expect(isBreakingHeadline({ sa: true, published: null }, now)).toBe(false);
    expect(isBreakingHeadline({ sa: false, published: "2026-12-19T19:00:00Z" }, now)).toBe(false);
  });
  it("counts only critical findings first seen in the last six hours", () => {
    expect(isBreakingFinding({ severity: "critical", iso2: "ZA", first_seen: "2026-12-19T18:30:00Z" }, now)).toBe(true);
    expect(isBreakingFinding({ severity: "high", iso2: "ZA", first_seen: "2026-12-19T18:30:00Z" }, now)).toBe(true);
    expect(isBreakingFinding({ severity: "medium", iso2: "ZA", first_seen: "2026-12-19T18:30:00Z" }, now)).toBe(false);
    expect(isBreakingFinding({ severity: "critical", iso2: null, first_seen: "2026-12-19T18:30:00Z" }, now)).toBe(false);
    expect(isBreakingFinding({ severity: "critical", iso2: "ZA", first_seen: "2026-12-18T18:30:00Z" }, now)).toBe(false);
  });
});
