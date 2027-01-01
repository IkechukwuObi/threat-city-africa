"use client";

import { useEffect, useMemo, useState } from "react";
import type { Latest, ThreatEvent } from "@/lib/types";

type Ring = [number, number][];
type Feature = {
  properties: { iso2: string; name: string };
  geometry:
    | { type: "Polygon"; coordinates: Ring[] }
    | { type: "MultiPolygon"; coordinates: Ring[][] };
};

type Frame = { w: number; e: number; n: number; s: number; k: number };
// Flat equirectangular frames: mainland Africa and Madagascar, or the inhabited world.
const AFRICA: Frame = { w: -18.5, e: 52.5, n: 38.5, s: -35.5, k: 10 };
const WORLD: Frame = { w: -170, e: 180, n: 78, s: -56, k: 2.2 };

const xy = (f: Frame, lng: number, lat: number): [number, number] => [
  (lng - f.w) * f.k,
  (f.n - lat) * f.k,
];

function path(f: Frame, feat: Feature): string {
  const polys =
    feat.geometry.type === "Polygon"
      ? [feat.geometry.coordinates]
      : feat.geometry.coordinates;
  return polys
    .map((poly) =>
      poly
        .map(
          (ring) =>
            "M" +
            ring
              .map(([lng, lat]) =>
                xy(f, lng, lat)
                  .map((v) => v.toFixed(1))
                  .join(","),
              )
              .join("L") +
            "Z",
        )
        .join(""),
    )
    .join("");
}

// One malachite ramp for counts, so it never reads as a severity colour; ochre marks South Africa.
const RAMP = ["#1b2622", "#21392f", "#285140", "#316c55", "#3f8c6d"];
const step = (n: number, max: number) =>
  n <= 0 || max <= 0
    ? -1
    : Math.min(
        RAMP.length - 1,
        Math.floor((Math.log1p(n) / Math.log1p(max)) * RAMP.length),
      );
const SEV_FILL: Record<string, string> = {
  critical: "var(--critical)",
  high: "var(--high)",
  medium: "var(--medium)",
};
/** A finding counts as just arrived for half an hour after the desk first saw it. */
export const isFresh = (e: ThreatEvent, now = Date.now()) =>
  !!e.first_seen && now - new Date(e.first_seen).getTime() < 30 * 60_000;

/** The context panel: countries shaded by addresses on public blocklists this refresh, with a
 * quiet marker where each finding's listed addresses sit (country level, South Africa by province).
 * No arcs and no incoming alerts: a marker that just arrived rings briefly, a few times. */
export default function ContextMap({
  data,
  events,
  onPick,
}: {
  data: Latest;
  events: ThreatEvent[];
  onPick?: (eventId: string) => void;
}) {
  const [view, setView] = useState<"world" | "africa">("world");
  const [africa, setAfrica] = useState<Feature[]>([]);
  const [world, setWorld] = useState<Feature[]>([]);
  useEffect(() => {
    fetch("/geo/africa.json")
      .then((r) => r.json())
      .then((g) => setAfrica(g.features as Feature[]))
      .catch(() => setAfrica([]));
    fetch("/geo/world.json")
      .then((r) => r.json())
      .then((g) => setWorld(g.features as Feature[]))
      .catch(() => setWorld([]));
  }, []);
  const frame = view === "world" ? WORLD : AFRICA;
  const W = (frame.e - frame.w) * frame.k;
  const H = (frame.n - frame.s) * frame.k;
  const counts = useMemo(
    () =>
      Object.fromEntries(
        [...(data.countries ?? []), ...(data.africa ?? [])].map((c) => [
          c.iso2,
          c.sources,
        ]),
      ),
    [data],
  );
  const paths = useMemo(() => {
    const shapes = view === "world" ? [...world, ...africa] : africa;
    return shapes.map((f) => ({ f, d: path(frame, f) }));
  }, [view, world, africa, frame]);
  const max = Math.max(
    0,
    ...paths.map(({ f }) => counts[f.properties.iso2] ?? 0),
  );
  const now = Date.now();
  const pins = events.filter(
    (e) =>
      !e.global &&
      e.lat != null &&
      e.lng != null &&
      (view === "world" ||
        (e.lng >= AFRICA.w &&
          e.lng <= AFRICA.e &&
          e.lat >= AFRICA.s &&
          e.lat <= AFRICA.n)),
  );
  // Africa view: the African countries from the full list plus the extra African rows, most listed
  // first (1 Jan: it showed only the extra rows, so "Zimbabwe 3" led while South Africa had 164).
  const top =
    view === "africa"
      ? [
          ...new Map(
            [
              ...(data.countries ?? []).filter((c) => String((c as { continent?: string }).continent ?? "").trim() === "Africa"),
              ...(data.africa ?? []),
            ].map((c) => [c.iso2, c]),
          ).values(),
        ]
          .sort((a, b) => (b.sources ?? 0) - (a.sources ?? 0))
          .slice(0, 5)
      : (data.countries ?? []).slice(0, 5);
  const r = view === "world" ? 4 : 9;

  return (
    <figure className="sd-map">
      <div className="sd-map-head">
        <h3>Where listed addresses sit</h3>
        <div className="seg" role="group" aria-label="Map area">
          <button
            aria-pressed={view === "world"}
            onClick={() => setView("world")}
          >
            World
          </button>
          <button
            aria-pressed={view === "africa"}
            onClick={() => setView("africa")}
          >
            Africa
          </button>
        </div>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Map shaded by addresses on public blocklists, with a marker for each finding. Most listed: ${top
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
              fill={s < 0 ? "#151c19" : RAMP[s]}
              stroke={za ? "var(--amber)" : "rgba(255,255,255,0.14)"}
              strokeWidth={za ? (view === "world" ? 1.5 : 3) : 0.6}
            >
              <title>
                {f.properties.name}: {n} listed addresses
              </title>
            </path>
          );
        })}
        {pins.map((e) => {
          const [x, y] = xy(frame, e.lng as number, e.lat as number);
          const fresh = isFresh(e, now);
          const fill = SEV_FILL[e.severity] ?? "var(--medium)";
          return (
            <g
              key={e.id}
              className={`pin ${fresh ? "pin-new" : ""}`}
              onClick={() => onPick?.(e.id)}
            >
              {fresh && (
                <circle
                  className="pin-ring"
                  cx={x}
                  cy={y}
                  r={r * 2.4}
                  fill="none"
                  stroke={fill}
                />
              )}
              <circle
                cx={x}
                cy={y}
                r={r}
                fill={fill}
                stroke="#0d1210"
                strokeWidth={view === "world" ? 1 : 2}
              >
                <title>
                  {e.title}, {e.region ? `${e.region}, ` : ""}
                  {e.country}: listed addresses, not a victim location
                </title>
              </circle>
            </g>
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
        <span className="sd-legend-pin">Finding</span>
      </div>
      <figcaption>
        Shading and markers show where addresses on public blocklists are
        registered, by country from DB-IP, and South Africa by province. They
        show where listed addresses sit, not who was attacked. A new finding
        rings a few times when it arrives.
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
