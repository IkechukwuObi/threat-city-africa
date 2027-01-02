import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CITIES,
  type Land,
  SPREAD_AREAS,
  onLand,
  SHIELD_M,
  bearingTo,
  borderEntry,
  shotPath,
  shotsFor,
} from "./city";
import { distanceKm } from "./city";
import type { Arc, ThreatEvent } from "./types";

const arc = (
  iso2: string,
  name: string,
  attacks: number,
  category: string,
): Arc => ({
  iso2,
  name,
  startLat: 55,
  startLng: 37,
  endLat: -26,
  endLng: 28,
  attacks,
  sources: attacks,
  category,
});
const flaw = (id: string, title: string): ThreatEvent =>
  ({
    id,
    kind: "exploited",
    title,
    source_name: "CISA KEV",
    source_url: "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
  }) as ThreatEvent;

describe("city shots", () => {
  const [jhb] = CITIES;
  const shots = shotsFor(
    jhb,
    [
      arc("RU", "Russia", 5480, "Web attack"),
      arc("ZA", "South Africa", 120, "Mail abuse"),
      arc("CN", "China", 1650, "SSH brute force"),
    ],
    [
      flaw(
        "k1",
        "Fortinet FortiAnalyzer and FortiManager under active exploitation",
      ),
      flaw("k2", "Vite under active exploitation"),
    ],
  );

  it("stops listed traffic at the shield and lets through only a flaw the city runs", () => {
    const through = shots.filter((s) => s.outcome === "through");
    expect(through).toHaveLength(1);
    expect(through[0].target.kind).toBe("hospital");
    expect(shots.find((s) => s.id.includes("k2"))?.outcome).toBe("stopped");
    expect(shots.some((s) => s.from.name === "South Africa")).toBe(false);
    expect(shots.find((s) => s.from.name === "Russia")?.target.kind).toBe(
      "bank",
    );
  });

  it("lands stopped traffic on a spot across the city, never on a building", () => {
    const s = shots.find((x) => x.outcome === "stopped" && x.from.name)!;
    const end = shotPath(s).at(-1)!;
    expect(end[0]).toBeCloseTo(s.land.lng, 6);
    expect(end[1]).toBeCloseTo(s.land.lat, 6);
    expect(s.land.z).toBe(0);
    for (const b of CITIES[0].buildings) {
      const d = Math.hypot((s.land.lng - b.lng) * 111_320, (s.land.lat - b.lat) * 110_574);
      expect(d).toBeGreaterThan(SHIELD_M);
    }
  });

  it("points the line toward the attackers", () => {
    expect(Math.round(bearingTo(28, -26, 28, 10))).toBe(0);
  });
});

describe("city volley", () => {
  it("lands stray hits on land, never in the sea, and gives every shot a card", () => {
    for (const c of CITIES) {
      const shots = shotsFor(
        c,
        [
          arc("US", "United States", 11000, "Web attack"),
          arc("CN", "China", 3000, "Scanning"),
        ],
        [],
      );
      expect(new Set(shots.map((s) => s.id)).size).toBe(shots.length);
      expect(shots.length).toBeGreaterThan(2);
      for (const s of shots) {
        expect(s.anchor.length).toBeGreaterThan(20);
        expect(s.action.length).toBeGreaterThan(10);
        const brg = bearingTo(c.center[0], c.center[1], s.land.lng, s.land.lat);
        const nearArea = (SPREAD_AREAS[c.id] ?? []).some(([x, y]) => Math.hypot((x - s.land.lng) * 111_320 * Math.cos((y * Math.PI) / 180), (y - s.land.lat) * 110_574) < 700);
        if (s.land.z === 0)
          expect(nearArea || (brg >= c.land[0] - 1 && brg <= c.land[1] + 1)).toBe(true);
      }
    }
  });
});

describe("city entry points", () => {
  const fc = JSON.parse(
    readFileSync(join(__dirname, "../public/geo/africa.json"), "utf8"),
  ) as {
    features: {
      properties: { iso2: string };
      geometry: { type: string; coordinates: unknown };
    }[];
  };
  const land: Land = [];
  for (const f of fc.features) {
    if (f.properties.iso2 !== "ZA" && f.properties.iso2 !== "LS") continue;
    if (f.geometry.type === "Polygon")
      land.push(f.geometry.coordinates as Land[number]);
    else land.push(...(f.geometry.coordinates as Land));
  }

  it("spreads lines only over real places on land", () => {
    for (const pts of Object.values(SPREAD_AREAS))
      for (const [x, y] of pts) expect(onLand(x, y, land), `${x},${y}`).toBe(true);
  });

  it("enters South Africa at the border along the real bearing", () => {
    // Due north of Johannesburg the border is the Limpopo, near 22.3 S.
    const [, lat] = borderEntry(28.04, -26.2, 0, land);
    expect(lat).toBeGreaterThan(-23);
    expect(lat).toBeLessThan(-21.8);
    // Due south-west of Cape Town the coast is a few kilometres off, so the line comes from the sea.
    const [lngC] = borderEntry(18.42, -33.92, 270, land);
    expect(lngC).toBeLessThan(18.3);
    expect(lngC).toBeGreaterThan(17.5);
  });

  it("starts traffic from inside the country at that place", () => {
    const jhb = CITIES[0];
    const ev = {
      id: "home-za",
      kind: "home",
      score: 1,
      severity: "high",
      title: "113 South African IPs flagged",
      detail: "",
      category: "Mail abuse",
      technique: "T1110",
      country: "South Africa",
      iso2: "ZA",
      lat: -26.7117,
      lng: 27.8379,
      global: false,
      metric: 113,
      region: "Gauteng",
      precision: "province",
      source_name: "blocklist.de",
      source_url: "https://lists.blocklist.de/lists/mail.txt",
      observed_at: "2026-12-12T00:00:00Z",
    } as ThreatEvent;
    const shots = shotsFor(jhb, [], [ev]);
    const home = shots.filter((s) => s.domestic);
    expect(home.length).toBe(1);
    // It lands across the city, not on a building and not on one fixed town (Ike, 29 Dec), and moves
    // with each refresh.
    expect(distanceKm(jhb.center[0], jhb.center[1], home[0].land.lng, home[0].land.lat)).toBeLessThan(40);
    const later = shotsFor(jhb, [], [ev], {}, [], "2026-12-12T00:15:00Z").filter((s) => s.domestic);
    expect(later[0].land.lng).not.toBeCloseTo(home[0].land.lng, 4);
    expect(home[0].anchor).toContain("Gauteng");
    expect(home[0].anchor).not.toContain("Vanderbijlpark");
  });

  it("spreads South African traffic over the towns DB-IP gives, labelled approximate", () => {
    const jhb = CITIES[0];
    const ev = {
      id: "home-za", kind: "home", score: 1, severity: "medium", title: "South African addresses on public blocklists", detail: "",
      category: "Scanning", technique: "T1595", country: "South Africa", iso2: "ZA", lat: -26.2, lng: 28.04, global: false, metric: 40,
      region: "Gauteng", precision: "province", source_name: "blocklist.de", source_url: "https://lists.blocklist.de/lists/all.txt",
      observed_at: "2026-12-16T00:00:00Z",
      towns: [
        { town: "Sandton", province: "Gauteng", lat: -26.107, lng: 28.056, n: 12 },
        { town: "Cape Town", province: "Western Cape", lat: -33.925, lng: 18.424, n: 9 },
        { town: "Tiny", province: "Gauteng", lat: -26.0, lng: 28.0, n: 2 },
        { town: "Vanderbijlpark", province: "Gauteng", lat: -26.712, lng: 27.838, n: 29 },
      ],
    } as ThreatEvent;
    const home = shotsFor(jhb, [], [ev]).filter((s) => s.domestic);
    expect(home.map((h) => h.from.name)).toEqual(["Sandton", "Cape Town", "Vanderbijlpark"]);
    // Vanderbijlpark is in the region, so it is spread across the city and marked area only, naming the town.
    expect(home[2].land.label).toContain("Area only");
    expect(home[2].land.label).toContain("Vanderbijlpark");
    // Sandton too: DB-IP's town is the provider's, so the pin is area only, never a fixed spot.
    expect(home[0].pin.label).toContain("Area only");
    expect(home[0].caption).toContain("approximate, ISP location");
    // Cape Town is not, so it comes in from the city's edge on its side.
    expect(home[1].land.label).toContain("facing Cape Town");
  });
});

describe("city headlines", () => {
  it("gives every shot a pin and an https source, so no headline goes out without one", () => {
    const shots = shotsFor(
      CITIES[0],
      [
        arc("US", "United States", 11000, "Web attack"),
        arc("CN", "China", 3000, "Scanning"),
      ],
      [],
    );
    expect(shots.length).toBeGreaterThan(0);
    for (const s of shots) {
      expect(s.source?.url.startsWith("https://")).toBe(true);
      expect(Number.isFinite(s.pin.lng) && Number.isFinite(s.pin.lat)).toBe(
        true,
      );
    }
  });
});

import { cityOfTheDay } from "./city";
describe("city of the day", () => {
  it("rotates Johannesburg, Cape Town, Durban by the Johannesburg date", () => {
    expect(cityOfTheDay(new Date("2026-12-19T06:00:00Z")).id).toBe("jhb");
    expect(cityOfTheDay(new Date("2026-12-20T06:00:00Z")).id).toBe("cpt");
    expect(cityOfTheDay(new Date("2026-12-21T06:00:00Z")).id).toBe("dbn");
    expect(cityOfTheDay(new Date("2026-12-22T06:00:00Z")).id).toBe("jhb");
    // 23:30 UTC on the 19th is already the 20th in Johannesburg.
    expect(cityOfTheDay(new Date("2026-12-19T23:30:00Z")).id).toBe("cpt");
  });
});

import { metroSpan } from "./city";
describe("metro span", () => {
  it("finds a middle and reach that cover the whole metro", () => {
    const jhb = CITIES.find((c) => c.id === "jhb")!;
    const { reachM } = metroSpan(jhb);
    expect(reachM).toBeGreaterThan(10_000);
    expect(reachM).toBeLessThan(60_000);
  });
});
