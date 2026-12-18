import { describe, expect, it } from "vitest";
import { placeOf, rankHeadlines, isSecurity, type NewsItem } from "./headlines";
import { CITIES, alertList, headlineShots, shotsFor } from "./city";

const now = Date.parse("2026-12-18T19:00:00Z");
const item = (id: string, title: string, extra: Partial<NewsItem> = {}): NewsItem => ({
  id, title, url: `https://example.org/${id}`, outlet: "News24", published: "2026-12-18T15:00:00Z", ...extra,
});

describe("headlines", () => {
  it("finds the place a story names, title first", () => {
    expect(placeOf("Scammers target Gauteng residents")?.city).toBe("jhb");
    expect(placeOf("Port hit", "Durban terminal offline")?.name).toBe("Durban");
    expect(placeOf("Transnet recovers")).toBeNull();
  });
  it("keeps only security stories", () => {
    expect(isSecurity("City Power relief from inflated bills", "a home caring for vulnerable girls")).toBe(false);
    expect(isSecurity("Hackers exploit eight Mitel flaws")).toBe(true);
  });
  it("puts South African stories first and folds one story into one entry", () => {
    const h = rankHeadlines(
      [
        item("a", "Polish energy giants report cyberattacks", { sa: false }),
        item("b", "Transnet cyberattack highlights limits of preparedness", { sa: true, sa_confidence: "certain" }),
        item("c", "Transnet clears the ports after cyber breach", { sa: true, sa_confidence: "certain", outlet: "ITWeb" }),
      ],
      [],
      now,
    );
    expect(h[0].sa).toBe(true);
    expect(h.filter((x) => x.title.includes("Transnet"))).toHaveLength(1);
    expect(h[0].also).toHaveLength(1);
  });
  it("leads the city view with headlines and pins only stories that name the city", () => {
    const jhb = CITIES.find((c) => c.id === "jhb")!;
    const heads = rankHeadlines(
      [
        item("g", "Scammers targeting Gauteng residents with fake housing offers", { sa: true, sa_confidence: "certain" }),
        item("w", "Hackers breach British tax agency", { sa: false }),
      ],
      [],
      now,
    );
    const shots = shotsFor(jhb, [], [], {}, heads);
    expect(shots[0].kind).toBe("headline");
    expect(shots[0].mapped).toBe(true);
    const global = headlineShots(jhb, heads).find((s) => s.news?.scope === "global")!;
    expect(global.mapped).toBe(false);
    expect(alertList(shots)[0].kind).toBe("headline");
  });
});

describe("not a data breach", () => {
  it("drops a breach of contract story", () => {
    expect(isSecurity("Prasa is buying locomotives it cannot run", "keeps buying trains to avoid a breach of contract")).toBe(false);
  });
});
