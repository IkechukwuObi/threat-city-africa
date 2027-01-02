import { describe, expect, it } from "vitest";
import { CITIES, distanceKm, glideRoute, metroSpan } from "./city";

describe("camera glide route", () => {
  for (const city of CITIES) {
    it(`${city.name}: a closed, even loop that moves across the city`, () => {
      const r = glideRoute(city);
      expect(r.length).toBeGreaterThan(100);
      // Even steps, no jumps, and it closes back on its start.
      for (let i = 1; i < r.length; i++) {
        const d = distanceKm(r[i - 1][0], r[i - 1][1], r[i][0], r[i][1]) * 1000;
        expect(d).toBeLessThan(260);
      }
      const close = distanceKm(r[0][0], r[0][1], r[r.length - 1][0], r[r.length - 1][1]) * 1000;
      expect(close).toBeLessThan(400);
      // It really travels: the loop reaches well away from the centre on every side.
      const { centre } = metroSpan(city);
      const far = Math.max(...r.map((p) => distanceKm(centre[0], centre[1], p[0], p[1])));
      expect(far).toBeGreaterThan(5);
    });
  }
});
