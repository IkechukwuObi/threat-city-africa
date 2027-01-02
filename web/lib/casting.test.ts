import { describe, expect, it } from "vitest";
import { CAST, castingProblems } from "./casting";

describe("voice casting rule", () => {
  it("never casts a voice of the wrong heritage or gender, and never shares one", () => {
    const wrong = castingProblems().filter((p) => !p.includes("has no voice yet"));
    expect(wrong).toEqual([]);
  });
  it("keeps Thandi a Black South African woman and the narrator a Black South African man", () => {
    expect(CAST.find((c) => c.agent === "Thandi")).toMatchObject({ heritage: "black", gender: "female" });
    expect(CAST.find((c) => c.agent === "Narrator")).toMatchObject({ heritage: "black", gender: "male" });
    expect(castingProblems().some((p) => p.startsWith("Thandi ") || p.startsWith("Narrator "))).toBe(false);
  });
  it("flags a white voice on an African name", () => {
    const bad = CAST.map((c) => (c.agent === "Thandi" ? { ...c, voice: "sVA93IA0GbmJsFel9ltt" } : c));
    expect(castingProblems(bad).join(" ")).toMatch(/Thandi is cast with Positiva, a white voice/);
  });
});
