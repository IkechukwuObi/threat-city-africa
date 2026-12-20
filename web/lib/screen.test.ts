import { describe, expect, it } from "vitest";
import { alertsBrief, cityBrief, currentScreenBrief, deskBrief, registerScreenBrief, standupBrief } from "./screen";

describe("Izwi's page briefs", () => {
  it("the newest page on screen wins, and the one under it returns when it leaves", () => {
    const a = registerScreenBrief(() => "desk");
    const b = registerScreenBrief(() => "city");
    expect(currentScreenBrief()).toBe("city");
    b();
    expect(currentScreenBrief()).toBe("desk");
    a();
    expect(currentScreenBrief()).toBe(null);
  });
  it("the desk brief uses the live numbers", () => {
    const t = deskBrief({ open: 27, critical: 0, high: 6, waiting: 0, ageMin: 4, top: { id: "TC-1", title: "Breach at a large Johannesburg bank.", state: "Investigating" } });
    expect(t).toContain("27 cases are open, 6 high.");
    expect(t).toContain("case TC-1: Breach at a large Johannesburg bank.");
    expect(t).toContain("Nothing is waiting on Martin");
    expect(t).toContain("4 minutes ago");
  });
  it("other pages say what is true", () => {
    expect(cityBrief({ city: "Durban", alerts: 1, stopped: 1, atRisk: 0, breaking: 0 })).toContain("1 alert is pinned");
    expect(standupBrief({ at: "2026-12-19T05:30:00Z", lines: [{ agent: "Izwi" }, { agent: "Gcina" }, { agent: "Izwi" }], proposals: 1, weekly: false })).toContain("2 agents report");
    expect(alertsBrief(["browser notifications", "Telegram"])).toContain("Live now: browser notifications and Telegram.");
  });
});
