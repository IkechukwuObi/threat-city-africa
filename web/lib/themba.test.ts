import { describe, expect, it } from "vitest";
import { problemFromFix, problemOf } from "./themba";

describe("Themba's problem, from the public files", () => {
  it("is nothing when every agent is on schedule and no health case is open", () => {
    expect(problemOf({ agents: [{ agent: "Sipho", status: "on schedule" }] }, { cases: [] })).toBeNull();
  });
  it("uses the agents' own words: who handed it over and how often it was seen", () => {
    const p = problemOf({ agents: [{ agent: "Themba", status: "errors", note: "helpdesk errors are rising" }] },
      { cases: [{ id: "HC-1", state: "Open", title: "Themba asked for help: predict", history: [{ agent: "Themba", note: "Handed to Tumelo" }, { agent: "Tumelo", note: "Picked up. Seen 26 times, so it is a repeat" }] }] });
    expect(p?.who).toBe("Tumelo");
    expect(p?.seen).toBe(26);
    expect(p?.line).toMatch(/^This one again\? Seen 26 times. Tumelo has it logged/);
    expect(p?.long).toBe(true);
  });
  it("picks network kit for a feed problem", () => {
    expect(problemOf({ agents: [{ agent: "Sipho", status: "errors", note: "a feed stopped answering" }] }, null)?.tool).toBe("crimper");
  });
  it("narrates step by step from the log, in plain words", () => {
    const p = problemOf({ agents: [{ agent: "Themba", status: "errors", note: "1 error, 0 fixed, 1 needs you: Early warning: agent-supervisor errors are rising (4 errors in its last 4 runs)" }] }, null);
    expect(p?.steps).toEqual(["The checks flagged it. Let me look.", "Errors are rising in the agent supervisor.", "Grabbing my cable tester.", "Testing the line end to end.", "Running the check again."]);
  });
  it("replays a past fix from its log entry alone", () => {
    const p = problemFromFix({ at: "2026-12-29T18:18:00Z", check: "pull", finding: "News was last pulled 47 minutes ago", action: "Re-ran the news pull", result: "fixed", times: 1 });
    expect(p.tool).toBe("crimper");
    expect(p.steps).toEqual(["My pull check flagged it. Let me look.", "News was last pulled 47 minutes ago.", "Grabbing my RJ45 crimper.", "Re-ran the news pull.", "Running the check again."]);
    expect(p.outcome).toBe("Fixed and checked.");
    expect(problemFromFix({ at: "x", check: "lines", finding: "a line names 1,000", action: "None", result: "escalated", times: 4 }).steps[0]).toBe("This one again? Seen 4 times.");
  });
});
