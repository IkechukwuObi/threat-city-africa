import { describe, expect, it } from "vitest";
import { currentScreen, registerScreen } from "./screen";
import { PAGES } from "./guide";

describe("Thandi's page explanations", () => {
  it("the newest view on screen wins, and the one under it returns when it leaves", () => {
    const a = registerScreen("desk");
    const b = registerScreen("city");
    expect(currentScreen()).toBe("city");
    b();
    expect(currentScreen()).toBe("desk");
    a();
    expect(currentScreen("/standup")).toBe("standup");
    expect(currentScreen("/")).toBe("home");
  });
  it("every page has a recorded explanation", () => {
    for (const id of ["desk", "city", "standup", "alerts", "explained", "privacy", "voices", "home"]) expect(PAGES.find((p) => p.id === id)?.text).toBeTruthy();
  });
});
