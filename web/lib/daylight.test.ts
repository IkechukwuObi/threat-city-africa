import { describe, expect, it } from "vitest";
import { sunTheme } from "./daylight";

describe("sunTheme", () => {
  it("is day at noon and night at midnight in Johannesburg", () => {
    expect(sunTheme(new Date("2026-12-17T10:00:00Z"))).toBe("day");
    expect(sunTheme(new Date("2026-12-17T22:00:00Z"))).toBe("night");
  });
  it("follows the longer December evening and the shorter June one", () => {
    expect(sunTheme(new Date("2026-12-17T16:45:00Z"))).toBe("day"); // 18:45 SAST
    expect(sunTheme(new Date("2026-06-17T16:45:00Z"))).toBe("night"); // 18:45 SAST
  });
});
