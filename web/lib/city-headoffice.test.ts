import { describe, expect, it } from "vitest";
import { CITIES, headlineShots } from "./city";
import { placeOf, type Headline } from "./headlines";

describe("head office pins", () => {
  it("says the pin is a head office area, not a place the report names", () => {
    const jhb = CITIES.find((c) => c.id === "jhb") ?? CITIES[0];
    const title = "FNB reports data breach";
    const h: Headline = { id: "h1", title, summary: "", outlet: "MyBroadband", url: null, published: null, sa: true, place: placeOf(title), score: 90, also: [] };
    expect(h.place?.org).toBe("FNB");
    const [shot] = headlineShots(jhb, [h]);
    const text = JSON.stringify(shot);
    expect(text).toContain("FNB head office area");
    expect(text).not.toContain("It names Sandton");
    expect(text).not.toContain("\"In Sandton\"");
  });
});
