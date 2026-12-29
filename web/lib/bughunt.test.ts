import { describe, expect, it } from "vitest";
import { checkNumbers, checkShape, checkText, unsupported } from "./bughunt";

describe("bug hunt", () => {
  it("flags a file with an empty list", () => {
    const f = checkShape({ "events.json": { events: [] } });
    expect(f.some((x) => !x.ok && x.finding.includes("events.json"))).toBe(true);
  });
  it("flags totals that do not add up", () => {
    const f = checkNumbers({
      "soc.json": { counts: { open: 5 }, cases: [{ state: "Triaged", stage: 2 }, { state: "Closed", stage: 6 }] },
      "scoreboard.json": { tp: 3, fp: 1, fn: 1, tn: 4, n: 10, precision: 0.75 },
    });
    expect(f.filter((x) => !x.ok)).toHaveLength(2);
  });
  it("flags a breach of contract story filed as a data breach", () => {
    const f = checkText({ "events.json": { events: [{ kind: "breach", title: "Prasa buys trains", detail: "to avoid a breach of contract" }] } });
    expect(f[0].check).toBe("tagging");
  });
  it("catches a CVE, a place and a number the record does not hold", () => {
    expect(unsupported("CVE-2024-1111 hit Durban, 12,400 addresses", "CVE-2024-2222 in the catalogue, 900 addresses")).toEqual(["CVE-2024-1111", "12,400", "Durban"]);
    expect(unsupported("CVE-2022-32793 confirmed in 2026", '{"cve":"CVE-2022-32793"}')).toEqual([]);
  });
});

describe("city view check", () => {
  it("fails when blocklist items crowd out the news", async () => {
    const { checkCityView } = await import("./bughunt");
    const f = checkCityView({ "events.json": { events: [] }, "news.json": { items: [] }, "latest.json": { arcs: [{ iso2: "US", name: "US", attacks: 9, sources: 9, startLng: 0, startLat: 0 }] } });
    expect(f.some((x) => !x.ok)).toBe(true);
  });
});

describe("rounded counts", () => {
  it("accepts a rounded count close to the record and still flags a wrong one", () => {
    expect(unsupported("about 5,700 addresses in the United States", '{"metric":5745}')).toEqual([]);
    expect(unsupported("about 9,700 addresses in the United States", '{"metric":5745}')).toEqual(["9,700"]);
    expect(unsupported("5,700 addresses in the United States", '{"metric":5745}')).toEqual(["5,700"]);
  });
});

describe("head office is not a place the story names", () => {
  it("still flags a town the source never names, when the source names only an organisation", () => {
    expect(unsupported("FNB branch hit in Durban", "FNB reports data breach")).toContain("Durban");
  });
});
