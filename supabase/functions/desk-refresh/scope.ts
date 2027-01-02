// South Africa first (Ike, 29 Dec): a case or headline belongs on the public site only when it relates
// to South Africa. That means South African people, companies, institutions or addresses, an attack from
// abroad on any of them, South African criminals caught or attacking abroad, or a flaw that a South
// African source links to South Africa. A story about a foreign company with no South African link
// leaves the public site. This file is shared: the Supabase functions run exactly this copy.

export const SCOPE_REASON = "Outside South Africa scope: no sourced South African link";

export type SaNews = { title: string; summary?: string; outlet: string; url: string };
export type ScopeEvent = { id?: string; kind?: string; iso2?: string | null; region?: string | null; country?: string | null; title?: string };
export type Scope = { ok: boolean; why: string; link?: SaNews };

/** The product's maker, from a flaw title like "SonicWall SMA1000 Appliances under active exploitation". */
export function vendorOf(title: string): string | null {
  const w = String(title ?? "").trim().split(/\s+/)[0] ?? "";
  return w.length >= 4 ? w : null;
}

/** Whether a finding relates to South Africa, and why. */
export function eventScope(e: ScopeEvent, saNews: SaNews[] = []): Scope {
  if (e.kind === "home") return { ok: true, why: "South African addresses" };
  if (e.iso2 === "ZA" || e.region) return { ok: true, why: "It happened in South Africa" };
  if (e.kind === "exploited") {
    const v = vendorOf(e.title ?? "");
    if (v) {
      const re = new RegExp(`\\b${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i");
      const link = saNews.find((n) => re.test(`${n.title} ${n.summary ?? ""}`));
      if (link) return { ok: true, why: `${link.outlet} links ${v} to South Africa`, link };
    }
    return { ok: false, why: "No South African source links this flaw to South Africa" };
  }
  return { ok: false, why: e.kind === "wave" ? "Addresses abroad, with no sign they target South Africa" : "No South African link" };
}

/** Whether a case stays on the public desk: by its finding when there is one, else by its place. */
export function caseScope(c: { place?: string | null }, e: ScopeEvent | undefined, saNews: SaNews[] = []): Scope {
  if (e) return eventScope(e, saNews);
  return c.place === "South Africa" ? { ok: true, why: "It happened in South Africa" } : { ok: false, why: "No South African link" };
}
