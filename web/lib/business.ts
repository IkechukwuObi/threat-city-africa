/**
 * The business line: one plain sentence on what an alert means for an organisation, for a CFO or a
 * board member, shown above the technical detail. Written by rules from the alert's own facts, so
 * it never adds a cost, a victim or a claim the source does not hold. It says "if" where the effect
 * depends on what the organisation runs or who it works with.
 */
export type BusinessInput = { kind?: string; title: string; category?: string | null; detail?: string | null; organisation?: string | null };

const has = (re: RegExp, ...t: (string | null | undefined)[]) => re.test(t.filter(Boolean).join(" "));

/** The product named in a flaw title: "Apple Multiple Products under active exploitation" gives "Apple Multiple Products". */
const productOf = (title: string) => title.replace(/\s+under active exploitation$/i, "").replace(/^Attackers are using a new flaw in /i, "").replace(/\.$/, "");

export function businessLine(x: BusinessInput): string {
  const t = x.title ?? "";
  const kind =
    x.kind ??
    (/under active exploitation|new flaw in/i.test(t) ? "exploited"
      : /blocklist|listed addresses|scanning ranges|background noise/i.test(t) ? "wave"
      : x.category === "Data breach" || /breach/i.test(t) ? "breach"
      : "news");
  if (kind === "exploited") {
    const p = productOf(t);
    return `If you run ${p}, attackers can use this to get in right now. Patching it is cheap next to a breach, so it belongs on this week's change list.`;
  }
  if (kind === "wave" || kind === "home" || kind === "network" || kind === "noise" || kind === "traffic")
    return "No spend and no action: this is everyday internet noise that a firewall using public blocklists already stops.";
  if (kind === "breach" || has(/\b(data breach|breach\w*|leak\w*|stolen data|exposed)\b/i, t, x.detail)) {
    const who = x.organisation ? ` at ${x.organisation}` : "";
    return `Customer data${who} may be in criminals' hands. If they are your supplier or your customers overlap, expect convincing phishing that uses it, and check what you shared with them.`;
  }
  if (has(/\b(ransomware|outage|offline|shut down|disrupt\w*|force majeure|cyber ?-?attack\w*)\b/i, t, x.detail))
    return "If a supplier or service like this goes down, your operations or payments can stop with it. Check that your continuity plan covers it.";
  if (has(/\b(scam\w*|fraud\w*|phishing|impersonat\w*|lures?)\b/i, t, x.detail))
    return "Your staff and customers may be the next targets. A short warning to them costs little and prevents losses.";
  if (has(/\b(cyber\w*|hack\w*|backdoor|malware|spyware|botnet)\b/i, t, x.detail))
    return "A live cyber incident. If the organisation named is your supplier or partner, ask them what was affected and whether your data was involved.";
  if (has(/\b(flaw\w*|vulnerab\w*|exploit\w*|patch\w*|cve-\d+)\b/i, t, x.detail))
    return "If you run the affected product, plan the patch. If not, no action is needed.";
  return "Worth knowing for the board. No direct action unless the organisation named is your supplier or partner.";
}
