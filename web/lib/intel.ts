/**
 * Lerato's news intel on a finding: the slow lane. Published reporting from the news feeds is matched
 * to each finding and adds context and a small amount of confidence, and gives Mandla something to check.
 * It never opens a case, never raises severity and never moves a case on by itself: only the live
 * feeds can do that. Shared with the attack refresh (scripts/sync_shared.sh copies it).
 */
// deno-lint-ignore-file no-explicit-any
type Any = any;

export type NewsItem = { id?: string; title: string; summary?: string; url?: string; outlet?: string; published?: string; sa?: boolean };
export type Intel = { matched: { title: string; outlet: string; url: string; published: string | null }[]; terms: string[]; note: string; boost: number };

const CATEGORY_TERMS: Record<string, string[]> = {
  "SSH brute force": ["brute force", "brute-force", "ssh"],
  "Login brute force": ["brute force", "brute-force", "credential stuffing", "password spraying", "account takeover"],
  "Web attack": ["web application", "sql injection", "web shell", "webshell"],
  "Mail abuse": ["phishing", "spam", "business email compromise", "bec"],
  "Compromised host": ["botnet", "compromised", "infected"],
  "Botnet C2": ["botnet", "command and control", "c2 server"],
  Scanning: ["scanning", "botnet"],
};
const STOP = new Set(["under", "active", "exploitation", "server", "the", "and", "for", "with", "multiple", "products"]);
const DAY = 864e5;

/** The words a news story would use for this finding: the product and its vendor, any CVE, or the attack type. */
export function intelTerms(e: Any): string[] {
  if (e.kind === "exploited") {
    const product = String(e.title ?? "").replace(/ under active exploitation$/i, "");
    const words = product.split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w.toLowerCase()));
    const cves = String(`${e.title ?? ""} ${e.detail ?? ""} ${e.cve ?? ""}`).match(/CVE-\d{4}-\d{4,7}/gi) ?? [];
    return [...new Set([product, ...cves, ...words].map((w) => w.toLowerCase()).filter(Boolean))];
  }
  return CATEGORY_TERMS[e.category] ?? [];
}

/** News from the last 14 days that names the finding. A whole word or phrase must appear in the title or summary. */
export function newsIntel(e: Any, items: NewsItem[], now: Date): Intel {
  const terms = intelTerms(e);
  if (!terms.length || e.kind === "breach")
    return { matched: [], terms, note: "", boost: 0 };
  const has = (text: string, t: string) => new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`, "i").test(text);
  // For a product, the full name, a CVE or two of its words must appear; one generic word is not enough.
  const product = e.kind === "exploited";
  const hits = items.filter((n) => {
    if (!n.url?.startsWith("https://")) return false;
    const age = n.published ? +now - +new Date(n.published) : 0;
    if (age > 14 * DAY || age < -DAY) return false;
    const text = `${n.title} ${n.summary ?? ""}`;
    if (!product) return terms.some((t) => has(text, t));
    if (has(text, terms[0]) || terms.some((t) => /^cve-/.test(t) && has(text, t))) return true;
    return terms.slice(1).filter((t) => !/^cve-/.test(t) && has(text, t)).length >= 2;
  });
  const matched = hits.slice(0, 3).map((n) => ({ title: n.title, outlet: n.outlet ?? "News", url: n.url!, published: n.published ?? null }));
  const outlets = [...new Set(matched.map((m) => m.outlet))];
  const note = matched.length
    ? `${hits.length} news ${hits.length === 1 ? "report" : "reports"} in the last 14 days ${hits.length === 1 ? "names" : "name"} this (${outlets.join(", ")}). Context only: news never opens or escalates a case.`
    : "No news report in the last 14 days names this, so the call rests on the live feeds alone.";
  // A small lift, capped: two or more outlets add 0.05, one adds 0.03.
  const boost = matched.length ? (outlets.length >= 2 ? 0.05 : 0.03) : 0;
  return { matched, terms, note, boost };
}
