/**
 * The business line: one plain sentence on what an alert means for an organisation, for a CFO or a
 * board member, shown above the technical detail. Written by rules from the alert's own facts (the
 * product, the place, the count, the outlets, the organisation), so it never adds a cost, a victim or
 * a claim the source does not hold. It says "if" where the effect depends on what the organisation
 * runs or who it works with.
 *
 * Ike, 29 Dec: "the text is remaining the same... switch up, not repetitive at all". Each kind has
 * several wordings, and the case's own id picks one, so two cases side by side read differently and
 * each names its own facts. None tells the reader to go and ask IT.
 */
export type BusinessInput = {
  kind?: string; title: string; category?: string | null; detail?: string | null; organisation?: string | null;
  /** The case or alert id, so each one gets its own wording. */
  id?: string | null;
  severity?: string | null;
  /** Where the addresses or the story sit, as the source puts it. */
  place?: string | null;
  /** How many listed addresses, for blocklist findings. */
  metric?: number | null;
  /** Who reported it, and how many outlets carry it. */
  source?: string | null;
  outlets?: number | null;
};

const has = (re: RegExp, ...t: (string | null | undefined)[]) => re.test(t.filter(Boolean).join(" "));

/** The product named in a flaw title: "Apple Multiple Products under active exploitation" gives "Apple Multiple Products". */
const productOf = (title: string) => title.replace(/\s+under active exploitation.*$/i, "").replace(/^Attackers are using a new flaw in /i, "").replace(/\.$/, "");

const pick = <T,>(xs: T[], seed: string): T => {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x1000193);
  return xs[(h >>> 0) % xs.length];
};
const about = (n: number) => (n >= 1000 ? `about ${(Math.round(n / 100) * 100).toLocaleString("en-ZA")}` : n >= 100 ? `about ${Math.round(n / 10) * 10}` : String(n));
const sevWord = (s?: string | null) => (s === "critical" ? "Critical" : s === "high" ? "High" : s === "medium" ? "Medium" : s === "low" ? "Low" : "");

export function businessLine(x: BusinessInput): string {
  const t = x.title ?? "";
  const seed = `${x.id ?? ""}|${t}`;
  const kind =
    x.kind ??
    (/under active exploitation|new flaw in/i.test(t) ? "exploited"
      : /blocklist|listed addresses|scanning ranges|background noise/i.test(t) ? "wave"
      : x.category === "Data breach" || /breach/i.test(t) ? "breach"
      : "news");
  const src = x.source?.trim() || null;
  if (kind === "exploited") {
    const p = productOf(t);
    const sev = sevWord(x.severity);
    return pick([
      `If ${p} runs anywhere in your business, attackers already have a way in. Patching it this week costs far less than a breach.`,
      `${sev ? `${sev} risk` : "Real risk"} for anyone running ${p}${src ? `: ${src} confirms it is being used in real attacks` : ", because it is being used in real attacks"}. It belongs at the top of this week's change list.`,
      `Only matters if you use ${p}. If you do, this is a door attackers are already walking through, so patch it before anything else.`,
      `The fix for ${p} already exists. The cost here is delay, not spend: every unpatched day is a day it can be used against you.`,
    ], seed);
  }
  if (kind === "home" || (kind === "wave" && /south africa/i.test(`${x.place ?? ""} ${t}`))) {
    const n = x.metric ? about(x.metric) : "These";
    return pick([
      `${n} South African addresses are on public blocklists, most likely infected local machines. If any sit in your own range, that is a clean-up job, not a purchase.`,
      `Local machines are misbehaving: ${n === "These" ? "these" : n} South African addresses are listed. Worth a look only if your provider or your own range is among them.`,
    ], seed);
  }
  if (kind === "wave" || kind === "network" || kind === "noise" || kind === "traffic") {
    const from = x.place ? ` from ${x.place}` : "";
    const n = x.metric ? `${about(x.metric)} addresses` : "These addresses";
    return pick([
      `No spend needed: ${n}${from} are on public blocklists, and a firewall that uses them already drops this.`,
      `Everyday internet noise${from}. If your edge firewall pulls public blocklists, it never reaches you.`,
      `${n}${from}, all already listed. Check your firewall uses the blocklists, and that is the whole job.`,
    ], seed);
  }
  const org = x.organisation?.trim() || null;
  const confirmed = (x.outlets ?? 0) > 1 ? `${x.outlets} outlets carry it, so treat it as confirmed.` : src ? `Only ${src} has it so far, so treat it as unconfirmed.` : "";
  if (kind === "breach" || has(/\b(data breach|breach\w*|leak\w*|stolen data|exposed)\b/i, t, x.detail)) {
    const who = org ?? "the company in this story";
    return pick([
      `Customer data at ${who} may be in criminals' hands. If you buy from them or share customers, expect phishing that uses it.`,
      `If ${who} is your supplier, ask them in writing what of yours was in the breach. ${confirmed}`.trim(),
      `No action for most businesses, unless you deal with ${who}. If you do, reset any shared passwords and warn staff about phishing.`,
    ], seed);
  }
  if (has(/\b(ransomware|outage|offline|shut down|disrupt\w*|force majeure|cyber ?-?attack\w*)\b/i, t, x.detail)) {
    const who = org ?? "a service like this";
    return pick([
      `If ${who} goes down and you rely on it, your operations or payments can stop with it. Check your continuity plan covers it.`,
      `An outage risk, not a spend: if you depend on ${who}, know your manual fallback before you need it. ${confirmed}`.trim(),
    ], seed);
  }
  if (has(/\b(scam\w*|fraud\w*|phishing|impersonat\w*|lures?)\b/i, t, x.detail))
    return pick([
      `Your staff and customers may be the next targets. A short warning to them costs little and prevents losses.`,
      `${org ? `Criminals are using the ${org} name. ` : ""}One message to staff and customers about how to spot this is cheaper than one paid fake invoice.`,
    ], seed);
  if (has(/\b(cyber\w*|hack\w*|backdoor|malware|spyware|botnet)\b/i, t, x.detail))
    return pick([
      `A live cyber incident${org ? ` at ${org}` : ""}. If they are your supplier or partner, ask what was affected and whether your data was involved.`,
      `${org ? `${org} is dealing with an attack. ` : ""}No action unless you work with them. If you do, watch for unusual requests that look like they come from them.`,
    ], seed);
  if (has(/\b(flaw\w*|vulnerab\w*|exploit\w*|patch\w*|cve-\d+)\b/i, t, x.detail))
    return pick([
      "If you run the affected product, plan the patch. If not, no action is needed.",
      "Only relevant if the product named is in your business. If it is, patch it on the next change window.",
    ], seed);
  return pick([
    "Worth knowing for the board. No direct action unless the organisation named is your supplier or partner.",
    `Context, not a call to act${org ? `, unless ${org} is your supplier or partner` : ""}.`,
  ], seed);
}
