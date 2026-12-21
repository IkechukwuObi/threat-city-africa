import { describe, expect, it } from "vitest";
import { caseConversation } from "./conversation";

const log = [
  { at: "1", agent: "Thandi", kind: "brief", text: "SANS ISC sensors logged 3,000 hostile connections." },
  { at: "2", agent: "Zanele", kind: "story", text: "What happened: The DShield sensor network ranked ranges among the busiest sources of internet scanning." },
  { at: "3", agent: "Kagiso", kind: "story", text: "I scored it 78 out of 100, which makes it high." },
  { at: "4", agent: "Mandla", kind: "check", text: "I checked it against SANS ISC DShield block list and blocklist.de. 9 of 9 checks passed. It stands." },
  { at: "5", agent: "Johan", kind: "action", text: "I issued the response. First step: list which services face the internet." },
];

describe("case conversation", () => {
  const c = caseConversation(log);
  it("keeps every log entry, in order, by the agent who wrote it", () => {
    expect(c.map((t) => t.agent)).toEqual(["Thandi", "Zanele", "Kagiso", "Mandla", "Johan"]);
    for (let i = 0; i < log.length; i++) expect(c[i].text.toLowerCase()).toContain(log[i].text.slice(0, 8).toLowerCase());
  });
  it("each agent answers the one before by name", () => {
    expect(c[3].to).toBe("Kagiso");
    expect(c[3].text).toMatch(/Kagiso/);
    expect(c[4].text).toMatch(/Mandla/);
  });
  it("explains a technical term once, in plain words", () => {
    const all = c.map((t) => t.text).join(" ");
    expect(all).toContain("DShield (a network of volunteer sensors");
    expect(all.match(/volunteer sensors/g)?.length).toBe(1);
    expect(all).toContain("scanning (machines knocking");
  });
});
