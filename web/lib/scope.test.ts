import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { caseScope, eventScope, vendorOf } from "./scope";

const news = [{ title: "Rain hacked and customer data exposed", outlet: "MyBroadband", url: "https://mybroadband.co.za/x" }];

describe("South Africa first", () => {
  it("keeps South African findings and addresses", () => {
    expect(eventScope({ kind: "home" }).ok).toBe(true);
    expect(eventScope({ kind: "breach", iso2: "ZA" }).ok).toBe(true);
    expect(eventScope({ kind: "wave", iso2: "ZA" }).ok).toBe(true);
  });
  it("drops foreign stories with no South African link", () => {
    expect(eventScope({ kind: "breach", iso2: null, title: "Nestlé - 1,048,287 breached accounts" }).ok).toBe(false);
    expect(eventScope({ kind: "wave", iso2: "US" }).ok).toBe(false);
  });
  it("keeps a flaw only when a South African source names its maker", () => {
    expect(eventScope({ kind: "exploited", title: "SonicWall SMA1000 Appliances under active exploitation" }, news).ok).toBe(false);
    const s = eventScope({ kind: "exploited", title: "SonicWall SMA1000 under active exploitation" }, [{ title: "SonicWall flaw hits South African firms", outlet: "ITWeb", url: "https://www.itweb.co.za/x" }]);
    expect(s.ok).toBe(true);
    expect(s.link?.outlet).toBe("ITWeb");
  });
  it("reads the maker from a flaw title", () => {
    expect(vendorOf("Quantum CatDV under active exploitation")).toBe("Quantum");
    expect(vendorOf("HP x")).toBe(null);
  });
  it("judges a case with no finding by its place", () => {
    expect(caseScope({ place: "South Africa" }, undefined).ok).toBe(true);
    expect(caseScope({ place: "Global" }, undefined).ok).toBe(false);
  });
  it("the Supabase functions run exactly this file", () => {
    const here = readFileSync(join(__dirname, "scope.ts"), "utf8");
    for (const fn of ["attack-refresh", "desk-refresh", "voice-render"]) expect(readFileSync(join(__dirname, "..", "..", "supabase", "functions", fn, "scope.ts"), "utf8")).toBe(here);
  });
});
