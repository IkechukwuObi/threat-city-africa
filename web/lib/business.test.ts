import { describe, expect, it } from "vitest";
import { businessLine } from "./business";
import { LENSES } from "./lenses";

describe("business line", () => {
  it("speaks to the business for each kind of alert", () => {
    expect(businessLine({ title: "Apple Multiple Products under active exploitation" })).toContain("If you run Apple Multiple Products");
    expect(businessLine({ title: "Mail server abuse: listed addresses in China" })).toContain("No spend and no action");
    expect(businessLine({ kind: "breach", title: "Sportsmans Warehouse customers caught in Yotpo data breach" })).toContain("Customer data");
    expect(businessLine({ kind: "headline", title: "South Africa: Transnet clears the ports, but cyber mystery lingers" })).toContain("supplier or partner");
    expect(businessLine({ kind: "headline", title: "Global: China-Linked Hackers Use Flood Lures in Sliver Phishing Campaign" })).toContain("staff and customers");
    expect(businessLine({ kind: "headline", title: "Polish energy giants report cyberattacks, warn of service disruptions" })).toContain("continuity plan");
    expect(businessLine({ kind: "headline", title: "In Gauteng: Scammers are targeting residents" })).toContain("staff and customers");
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
