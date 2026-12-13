"use client";

import { useEffect, useMemo, useState } from "react";
import type { Latest } from "@/lib/types";

type Ring = [number, number][];
type Feature = {
  properties: { iso2: string; name: string };
  geometry:
    | { type: "Polygon"; coordinates: Ring[] }
    | { type: "MultiPolygon"; coordinates: Ring[][] };
};

// A flat equirectangular frame around mainland Africa and Madagascar.
const W0 = -18.5;
const E0 = 52.5;
const N0 = 38.5;
const S0 = -35.5;
const K = 10;
const W = (E0 - W0) * K;
const H = (N0 - S0) * K;
const px = ([lng, lat]: [number, number]) =>
  `${((lng - W0) * K).toFixed(1)},${((N0 - lat) * K).toFixed(1)}`;

function path(f: Feature): string {
  const polys =
    f.geometry.type === "Polygon"
      ? [f.geometry.coordinates]
      : f.geometry.coordinates;
  return polys
    .map((poly) => poly.map((ring) => "M" + ring.map(px).join("L") + "Z").join(""))
    .join("");
}

// One blue ramp for counts, so it never reads as a severity colour; amber marks South Africa.
const RAMP = ["#1a2433", "#21364f", "#2b4c70", "#3a6894", "#5288bb"];
const step = (n: number, max: number) =>
  n <= 0 || max <= 0
    ? -1
    : Math.min(RAMP.length - 1, Math.floor((Math.log1p(n) / Math.log1p(max)) * RAMP.length));

/** The context panel: African countries shaded by addresses on public blocklists this refresh.
 * Static on purpose: no incoming alerts fly here. It refreshes when the data refreshes. */
export default function AfricaMap({ data }: { data: Latest }) {
  const [features, setFeatures] = useState<Feature[] | null>(null);
  useEffect(() => {
    fetch("/geo/africa.json")
      .then((r) => r.json())
      .then((g) => setFeatures(g.features as Feature[]))
      .catch(() => setFeatures([]));
  }, []);
  const counts = useMemo(
    () => Object.fromEntries((data.africa ?? []).map((c) => [c.iso2, c.sources])),
    [data],
  );
  const max = Math.max(0, ...Object.values(counts));
  const top = (data.africa ?? []).slice(0, 5);
  const paths = useMemo(
    () => (features ?? []).map((f) => ({ f, d: path(f) })),
    [features],
  );

  return (
    <figure className="sd-map">
      <h3>Africa this refresh</h3>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Map of Africa shaded by addresses on public blocklists. Most listed: ${top
          .map((c) => `${c.name} ${c.sources}`)
          .join(", ")}.`}
      >
        {paths.map(({ f, d }) => {
          const n = counts[f.properties.iso2] ?? 0;
          const s = step(n, max);
          const za = f.properties.iso2 === "ZA";
          return (
            <path
              key={f.properties.iso2 + f.properties.name}
              d={d}
              fill={s < 0 ? "#111823" : RAMP[s]}
              stroke={za ? "var(--amber)" : "rgba(255,255,255,0.14)"}
              strokeWidth={za ? 3 : 1}
            >
              <title>
                {f.properties.name}: {n} listed addresses
              </title>
            </path>
          );
        })}
      </svg>
      <div className="sd-legend" aria-hidden>
        <span>Fewer</span>
        {RAMP.map((c) => (
          <i key={c} style={{ background: c }} />
        ))}
        <span>More</span>
        <span className="sd-legend-za">South Africa outlined</span>
      </div>
      <figcaption>
        Shading counts source addresses on public blocklists, placed by
        country from DB-IP. It shows where listed addresses sit, not who was
        attacked.
      </figcaption>
      {top.length > 0 && (
        <ol className="sd-top">
          {top.map((c) => (
            <li key={c.iso2}>
              {c.name} <span className="num">{c.sources}</span>
            </li>
          ))}
        </ol>
      )}
    </figure>
  );
}
