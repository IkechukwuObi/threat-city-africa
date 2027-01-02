import { describe, expect, it } from "vitest";
import { placeOf, rankHeadlines, isSecurity, type NewsItem } from "./headlines";
import { CITIES, alertList, cityAlerts, headlineShots, shotsFor } from "./city";

const now = Date.parse("2026-12-18T19:00:00Z");
const item = (id: string, title: string, extra: Partial<NewsItem> = {}): NewsItem => ({
  id, title, url: `https://example.org/${id}`, outlet: "News24", published: "2026-12-18T15:00:00Z", ...extra,
});

describe("headlines", () => {
  it("finds the place a story names, title first", () => {
    expect(placeOf("Scammers target Gauteng residents")?.city).toBe("jhb");
    expect(placeOf("Port hit", "Durban terminal offline")?.name).toBe("Durban");
    // An organisation it names puts the story at that organisation's head office area.
    expect(placeOf("Transnet recovers")?.org).toBe("Transnet");
    expect(placeOf("A breach discovery at a retailer")).toBeNull();
  });
  it("keeps only security stories", () => {
    expect(isSecurity("City Power relief from inflated bills", "a home caring for vulnerable girls")).toBe(false);
    // 29 Dec: the help desk flagged Blackboard's outage as "not about security".
    expect(isSecurity("Blackboard takes its learning platform offline worldwide over security incident, cutting off universities")).toBe(true);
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
    expect(global.pin.label).toContain("Area only");
    expect(alertList(shots)[0].kind).toBe("headline");
  });
});

describe("not a data breach", () => {
  it("drops a breach of contract story", () => {
    expect(isSecurity("Prasa is buying locomotives it cannot run", "keeps buying trains to avoid a breach of contract")).toBe(false);
  });
});

describe("city view alerts", () => {
  it("shows headlines, then flaws, then one background noise row, never a swarm of blocklist lines", () => {
    const jhb = CITIES.find((c) => c.id === "jhb")!;
    const heads = rankHeadlines([item("w", "Hackers breach British tax agency", { sa: false })], [], now);
    const arcs = [
      { iso2: "US", name: "United States", attacks: 500, sources: 500, startLng: -98, startLat: 39, category: "SSH brute force" },
      { iso2: "CN", name: "China", attacks: 300, sources: 300, startLng: 104, startLat: 35, category: "Web attack" },
    ] as never[];
    const s = cityAlerts(jhb, arcs, [], {}, heads);
    expect(s[0].kind).toBe("headline");
    expect(s[0].mapped).toBe(true);
    expect(s.filter((x) => x.kind === "traffic" || x.kind === "home")).toHaveLength(0);
    expect(s.filter((x) => x.kind === "noise")).toHaveLength(1);
    expect(s.at(-1)!.caption).toContain("800 listed addresses from 2 countries");
  });
});

describe("what leads", () => {
  it("puts a cyberattack on national ports above a housing scam", () => {
    const h = rankHeadlines(
      [
        item("s", "WARNING | Scammers are targeting Gauteng residents seeking government homes", { sa: true, sa_confidence: "certain", summary: "Fraudsters exploit housing shortage, targeting vulnerable families" }),
        item("t", "Transnet clears the ports, but cyber mystery lingers", { sa: true, sa_confidence: "certain", summary: "investigating how hackers got in" }),
      ],
      [],
      now,
    );
    expect(h[0].title).toContain("Transnet");
    const jhb = CITIES.find((c) => c.id === "jhb")!;
    expect(cityAlerts(jhb, [], [], {}, h)[0].caption).toContain("Transnet");
  });
});
