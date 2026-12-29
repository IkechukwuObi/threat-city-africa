import { describe, expect, it } from "vitest";
import { problemOf } from "./themba";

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
});
