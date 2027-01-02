import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import { join } from "path";
import { PLAN } from "./agents";

describe("agent brief", () => {
  const dir = join(__dirname, "..", "..", "docs", "agents");
  it("has a role card for every agent in the plan, and one version across the three files", () => {
    const roles = readFileSync(join(dir, "ROLES.md"), "utf8");
    for (const p of PLAN) expect(roles).toContain(`## ${p.agent}:`);
    const v = (f: string) => readFileSync(join(dir, f), "utf8").match(/Version: (\d{4}-\d{2}-\d{2}\.\d+)/)?.[1];
    expect(v("MISSION.md")).toBe(v("ROLES.md"));
    expect(v("MISSION.md")).toBe(v("CODEMAP.md"));
  });
});
