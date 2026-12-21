import { describe, expect, it } from "vitest";
import { byStory, cleanText } from "./archive";
import { capNoise } from "./consistency";

describe("case text", () => {
  it("turns double encoded HTML codes into plain text", () => {
    expect(cleanText("Toys R Us&amp;nbsp;&amp;nbsp; customer data")).toBe("Toys R Us customer data");
    expect(cleanText("Transnet &amp;amp; ports")).toBe("Transnet & ports");
  });
});

describe("closed cases by story", () => {
  it("shows a story once with how many times it was seen", () => {
    const c = (id: string, story: string, closed: string) => ({ id, title: id, severity: "high", place: null, opened_at: closed, closed_at: closed, closed_by: null, reason: "", minutes_open: 1, steps: [], story });
    const out = byStory([c("A", "s1", "2026-12-20"), c("B", "s1", "2026-12-19"), c("C", "s2", "2026-12-18")]);
    expect(out.map((x) => [x.id, x.times])).toEqual([["A", 2], ["C", 1]]);
  });
});

describe("blocklist share of the findings", () => {
  const ev = (id: string, kind: string, metric = 1) => ({ id, kind, metric });
  it("keeps blocklist items at a third when news and flaws can fill the list", () => {
    const news = Array.from({ length: 15 }, (_, i) => ev(`n${i}`, i < 9 ? "breach" : "exploited"));
    const noise = Array.from({ length: 14 }, (_, i) => ev(`w${i}`, i === 0 ? "home" : "wave", i));
    const out = capNoise([...news, ...noise], ["w0"]);
    const noisy = out.filter((e) => e.kind !== "breach" && e.kind !== "exploited");
    expect(noisy.length).toBe(7);
    expect(noisy.length / out.length).toBeLessThanOrEqual(1 / 3);
    expect(noisy.some((e) => e.id === "w0")).toBe(true);
    expect(noisy.some((e) => e.id === "w13")).toBe(true);
  });
  it("keeps three when there is little news", () => {
    const out = capNoise([ev("n1", "breach"), ...Array.from({ length: 8 }, (_, i) => ev(`w${i}`, "wave", i))]);
    expect(out.length).toBe(4);
  });
});

import { checkPhone } from "./bughunt";
describe("phone layout check", () => {
  it("names a case with a long unbroken word or no lines", () => {
    const soc = { cases: [
      { id: "TC-1", state: "Triaged", title: "SuperLongUnbrokenOrganisationNameHoldingsProprietaryLimitedSA breach", thread: [{ text: "ok" }] },
      { id: "TC-2", state: "Triaged", title: "Fine", thread: [] },
      { id: "TC-3", state: "Triaged", title: "Fine", thread: [{ text: "See https://example.com/a-very-long-link-that-is-allowed-to-wrap-anywhere-now" }] },
    ] };
    const f = checkPhone({ "soc.json": soc } as never)[0];
    expect(f.ok).toBe(false);
    expect(f.finding).toContain("TC-1");
    expect(f.finding).toContain("TC-2 has no lines");
    expect(f.finding).not.toContain("TC-3");
  });
});
