// Gap one (Ike, 29 Dec: "Build the rule"): agents decide low-risk cases on their own, so the human
// queue holds only the big calls. Shared by the attack refresh and the site's tests.
//
// Agents decide alone: a low or medium case whose advice is only to block addresses on a public
// blocklist or to patch a product, once Mandla's checks on the finding all pass.
// Still waits for Martin: anything critical or high, closing a case as a false positive, a case that
// names a South African company, a case Mandla held back or capped, and any case Martin has already
// sent back (an undo stands).

export const RULE = "low-risk-v1";

export type AutoCase = { severity?: string; approval?: { needs?: string; status?: string; undone?: boolean } | null };
export type AutoFinding = {
  id?: string; kind?: string; severity?: string; iso2?: string | null; region?: string | null; organisation?: string | null;
  checks?: { verdict?: string; passed?: number; total?: number } | null;
};

/** The reasons agents may decide this case alone, or null when it must wait for Martin. */
export function lowRisk(c: AutoCase, e: AutoFinding): string[] | null {
  const a = c.approval;
  if (!a || a.needs !== "human" || a.status !== "waiting" || a.undone) return null;
  const sev = e.severity ?? c.severity ?? "";
  if (sev !== "low" && sev !== "medium") return null;
  const id = String(e.id ?? "");
  const patch = e.kind === "exploited" && id.startsWith("kev-");
  const block = /^(wave|subnet)-/.test(id);
  if (!patch && !block) return null;
  if (e.iso2 === "ZA" || e.region || e.organisation) return null;
  const ck = e.checks;
  if (!ck || ck.verdict !== "pass" || !ck.total || ck.passed !== ck.total) return null;
  return [
    `it is ${sev}, not critical or high`,
    patch ? "the advice is only to patch a product" : "the advice is only to block addresses on a public blocklist",
    `Mandla's ${ck.total} checks on the finding all passed`,
    "it names no South African company",
  ];
}
