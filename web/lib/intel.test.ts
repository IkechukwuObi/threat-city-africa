import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newsIntel } from "./intel";

const now = new Date("2026-12-16T12:00:00Z");
const item = (title: string, days = 1, outlet = "ITWeb") => ({ title, url: "https://example.org/" + title.length, outlet, published: new Date(+now - days * 864e5).toISOString() });

describe("news intel", () => {
  it("matches a product named in the news, adds a small lift and never more", () => {
    const e = { kind: "exploited", title: "ONLYOFFICE Workspace under active exploitation" };
    const r = newsIntel(e, [item("Attackers target ONLYOFFICE Workspace servers"), item("Weather in Durban")], now);
    expect(r.matched).toHaveLength(1);
    expect(r.boost).toBeLessThanOrEqual(0.05);
    expect(r.note).toContain("never opens or escalates");
  });
  it("ignores old stories and one generic word", () => {
    const e = { kind: "exploited", title: "Microsoft Windows Server under active exploitation" };
    const r = newsIntel(e, [item("Microsoft results beat forecasts"), item("Microsoft Windows Server flaw", 30)], now);
    expect(r.matched).toHaveLength(0);
    expect(r.boost).toBe(0);
  });
  it("matches attack types by phrase", () => {
    const e = { kind: "attack", category: "Login brute force" };
    expect(newsIntel(e, [item("Credential stuffing hits SA retailer")], now).matched).toHaveLength(1);
  });
  it("is the same file as the attack refresh copy", () => {
    const here = readFileSync(join(__dirname, "intel.ts"), "utf8");
    expect(readFileSync(join(__dirname, "..", "..", "supabase", "functions", "attack-refresh", "intel.ts"), "utf8")).toBe(here);
  });
});
