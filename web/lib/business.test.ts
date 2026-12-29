import { describe, expect, it } from "vitest";
import { businessLine } from "./business";
import { LENSES } from "./lenses";

describe("business line", () => {
  it("speaks to the business for each kind of alert, naming its own facts", () => {
    expect(businessLine({ title: "Apple Multiple Products under active exploitation" })).toContain("Apple Multiple Products");
    expect(businessLine({ title: "Mail server abuse: listed addresses in China", place: "China", metric: 980 })).toMatch(/China|blocklists/);
    expect(businessLine({ kind: "breach", title: "Sportsmans Warehouse customers caught in Yotpo data breach", organisation: "Yotpo" })).toContain("Yotpo");
    expect(businessLine({ kind: "headline", title: "Polish energy giants report cyberattacks, warn of service disruptions" })).toMatch(/continuity|fallback/);
    expect(businessLine({ kind: "headline", title: "In Gauteng: Scammers are targeting residents" })).toMatch(/staff and customers/);
  });
  it("never tells the reader to go and ask IT, and varies the wording between cases", () => {
    const lines = new Set<string>();
    for (const id of ["TC-1", "TC-2", "TC-3", "TC-4", "TC-5", "TC-6", "TC-7", "TC-8"]) {
      const l = businessLine({ id, title: "Quantum CatDV under active exploitation", severity: "medium", source: "NIST National Vulnerability Database" });
      expect(l).not.toMatch(/ask (your )?IT/i);
      lines.add(l);
    }
    expect(lines.size).toBeGreaterThan(2);
  });
  it("names no amount or victim the source did not give", () => {
    for (const t of ["Drupal Core under active exploitation", "Hackers breach British tax agency"]) expect(businessLine({ title: t })).not.toMatch(/R\d|\$\d|million/);
  });
});

describe("lenses", () => {
  it("ties stories to a sector only by their own words", () => {
    const banks = LENSES.find((l) => l.id === "banks")!.match;
    const muni = LENSES.find((l) => l.id === "municipalities")!.match;
    expect(banks.test("SABRIC warns of card fraud over the holidays")).toBe(true);
    expect(banks.test("New Rust backdoor deployed via ClickFix")).toBe(false);
    expect(muni.test("Transnet clears the ports, but cyber mystery lingers")).toBe(true);
    expect(muni.test("EVE Online data breach exposes players")).toBe(false);
  });
});
