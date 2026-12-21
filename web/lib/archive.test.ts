import { describe, expect, it } from "vitest";
import { archiveClosed, durationText, toClosed } from "./archive";

const closed = {
  id: "TC-1", title: "Web attacks from Russia", severity: "medium", place: "Russia", state: "Closed",
  opened_at: "2026-12-16T10:00:00Z", updated_at: "2026-12-16T13:30:00Z", close_reason: "Off the feeds for two refreshes in a row",
  history: [
    { at: "2026-12-16T10:00:00Z", agent: "Kagiso", state: "Triaged", note: "Scored." },
    { at: "2026-12-16T13:30:00Z", agent: "Zanele", state: "Closed", note: "Closed: off the feeds." },
  ],
};

describe("closed case archive", () => {
  it("keeps the real open and close times, who closed it and why", () => {
    const k = toClosed(closed)!;
    expect(k.minutes_open).toBe(210);
    expect(k.closed_by).toBe("Zanele");
    expect(k.reason).toBe("Off the feeds for two refreshes in a row");
    expect(durationText(k.minutes_open)).toBe("3 h 30 min");
  });

  it("ignores open cases and keeps earlier archived ones", () => {
    const first = archiveClosed(null, [closed, { ...closed, id: "TC-2", state: "Triaged" }], "2026-12-16T14:00:00Z");
    expect(first.total).toBe(1);
    const later = archiveClosed(first, [{ ...closed, id: "TC-3", event_id: "other-story", title: "Another story", opened_at: "2026-12-17T10:00:00Z", history: [{ at: "2026-12-17T11:00:00Z", agent: "Martin", state: "Closed" }] }], "2026-12-17T12:00:00Z");
    expect(later.cases.map((c) => c.id)).toEqual(["TC-3", "TC-1"]);
    // The same story closing again keeps one row and counts the closings.
    const again = archiveClosed(later, [{ ...closed, id: "TC-4", opened_at: "2026-12-18T10:00:00Z", history: [{ at: "2026-12-18T11:00:00Z", agent: "Zanele", state: "Closed" }] }], "2026-12-18T12:00:00Z");
    expect(again.cases.map((c) => [c.id, c.times])).toEqual([["TC-4", 2], ["TC-3", 1]]);
    expect(again.stories).toBe(2);
    expect(again.total).toBe(2);
    expect(again.closings).toBe(3);
    expect(durationText(3 * 1440 + 125)).toBe("3 d 2 h");
  });
});
