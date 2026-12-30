"use client";

import { caseScripts } from "../lib/narrate";
import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import type { PickingInfo } from "@deck.gl/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CITIES,
  CITY_ZOOM,
  MAIN_AREAS,
  SUBURB_ZOOM,
  type City,
  type Land,
  SAT_STREET_ZOOM,
  STREET_ZOOM,
  type Shot,
  SHIELD_M,
  footprint,
  shotPath,
  cityAlerts,
  cityOfTheDay,
  metroSpan,
  glideRoute,
  bearingTo,
  offset,
  alertList,
} from "@/lib/city";
import { playableNow, preloadCues, setCaseReading, speakLines, speechUnlocked, stopSpeaking, unlockSpeech } from "@/lib/voice";
import { PAGES } from "@/lib/guide";
import { cityBeats, greeting, NEXT_ALERT, readOf, sourceLine, type CityTalk } from "@/lib/cityVoice";
import { safeSourceUrl } from "@/lib/events";
import { getLive } from "@/lib/live";
import { isBreakingFinding, rankHeadlines, type NewsItem } from "@/lib/headlines";
import { businessLine } from "@/lib/business";
import { LENSES } from "@/lib/lenses";
import { registerScreen } from "@/lib/screen";
import type { Arc, Desk, Soc, ThreatEvent } from "@/lib/types";
import AgentRail from "./AgentRail";
import SocPanel from "./SocPanel";
import { caseTeamLines } from "@/lib/caseTeam";
import {
  STYLE_DARK,
  STYLE_FALLBACK,
  addBuildings,
  addSatellite,
  dayPaint,
  hasEsri,
  nightPaint,
  showSatellite,
} from "./DeepZoom";
import ViewSwitch from "./ViewSwitch";

/**
 * The city screen. Real streets, terrain and buildings from open data; three towers in the middle
 * that stand for sectors (a large bank, a public hospital, a municipal office), not named organisations; tonight's real attack traffic thrown at them. Each shot either stops
 * at the shield or is marked at risk, with the reason in one plain sentence.
 */

/** Evenly spaced points along a polyline, so something riding it moves at a steady speed. */
function resample(pts: [number, number][], n: number): [number, number, number][] {
  const kx = 111_320 * Math.cos((pts[0][1] * Math.PI) / 180);
  const ky = 110_574;
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + Math.hypot((pts[i][0] - pts[i - 1][0]) * kx, (pts[i][1] - pts[i - 1][1]) * ky));
  const total = cum[cum.length - 1] || 1;
  const out: [number, number, number][] = [];
  let j = 1;
  for (let i = 0; i <= n; i++) {
    const d = (i / n) * total;
    while (j < pts.length - 1 && cum[j] < d) j++;
    const seg = cum[j] - cum[j - 1] || 1;
    const u = Math.min(1, Math.max(0, (d - cum[j - 1]) / seg));
    out.push([pts[j - 1][0] + (pts[j][0] - pts[j - 1][0]) * u, pts[j - 1][1] + (pts[j][1] - pts[j - 1][1]) * u, 0]);
  }
  return out;
}

/** Calmer, more natural map: only the big well known places are named, mountains and green land read. */
function naturalLook(m: maplibregl.Map, day: boolean) {
  const layers = m.getStyle().layers ?? [];
  for (const l of layers) {
    try {
      if (day && l.type === "background") m.setPaintProperty(l.id, "background-color", "#bcc6cf");
      if (day && l.type === "fill" && !/water|ocean|lake|river|park|wood|forest|grass|landcover|building/.test(l.id))
        m.setPaintProperty(l.id, "fill-color", "#bcc6cf");
      if (day && l.type === "fill" && /water|ocean|lake|river/.test(l.id)) m.setPaintProperty(l.id, "fill-color", "#8fb2d0");
      if (l.type === "fill" && /wood|forest/.test(l.id)) m.setPaintProperty(l.id, "fill-color", day ? "#9fbf92" : "#10281c");
      if (l.type === "fill" && /park|grass/.test(l.id)) m.setPaintProperty(l.id, "fill-color", day ? "#adc9a0" : "#0e2219");
    } catch {
      /* a layer without that property */
    }
  }
  // Named peaks, so the mountains are named as well as shaded.
  try {
    const source = Object.keys(m.getStyle().sources ?? {}).find((k) => /openmaptiles|vector/.test(k));
    const font = layers.map((l) => (l.type === "symbol" ? m.getLayoutProperty(l.id, "text-font") : null)).find(Boolean);
    if (source && !m.getLayer("tc-peaks")) {
      const filter: maplibregl.FilterSpecification = ["all", ["has", "name"], ["<=", ["coalesce", ["get", "rank"], 9], 3]];
      m.addLayer({
        id: "tc-peaks-dot",
        type: "circle",
        source,
        "source-layer": "mountain_peak",
        minzoom: 8,
        filter,
        paint: { "circle-radius": 3, "circle-color": day ? "#7a5a3a" : "#c9a36a", "circle-stroke-color": day ? "#ffffff" : "#060a11", "circle-stroke-width": 1 },
      });
      m.addLayer({
        id: "tc-peaks",
        type: "symbol",
        source,
        "source-layer": "mountain_peak",
        minzoom: 8,
        filter,
        layout: {
          "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]],
          "text-size": 12,
          "text-offset": [0, 0.9],
          "text-anchor": "top",
          ...(font ? { "text-font": font as string[] } : {}),
        },
        paint: { "text-color": day ? "#5a4128" : "#e3c999", "text-halo-color": day ? "#ffffff" : "#060a11", "text-halo-width": 1.6 },
      });
    }
  } catch {
    /* peaks are a nice to have */
  }
}

/** The map's own suburb and village names wait until you zoom in; the main areas are named from
 * the start, and a click on any area name flies the camera there. */
/** The camera circles the city steadily; alerts never pull it away (Ike asked for a steady hover). */
const STEADY_HOVER = true as boolean;
const AREA_LAYER = "tc-areas";
function mainAreas(m: maplibregl.Map, day: boolean) {
  const layers = m.getStyle().layers ?? [];
  for (const l of layers) {
    const sl = (l as { "source-layer"?: string })["source-layer"];
    if (l.type !== "symbol" || sl !== "place") continue;
    if (/city|country|state|continent/i.test(l.id)) continue;
    try {
      m.setLayerZoomRange(l.id, SUBURB_ZOOM, 24);
    } catch {
      /* leave it */
    }
  }
  if (m.getLayer(AREA_LAYER)) return;
  const font = layers.map((l) => (l.type === "symbol" ? m.getLayoutProperty(l.id, "text-font") : null)).find(Boolean);
  try {
    m.addSource(AREA_LAYER, {
      type: "geojson",
      data: {
        type: "FeatureCollection",
        features: MAIN_AREAS.map((a) => ({
          type: "Feature",
          properties: { name: a.name },
          geometry: { type: "Point", coordinates: [a.lng, a.lat] },
        })),
      },
    });
    m.addLayer({
      id: AREA_LAYER,
      type: "symbol",
      source: AREA_LAYER,
      minzoom: 8,
      maxzoom: SUBURB_ZOOM + 0.6,
      layout: {
        "text-field": ["get", "name"],
        "text-size": ["interpolate", ["linear"], ["zoom"], 8, 11, 12, 15],
        "text-allow-overlap": false,
        "text-padding": 12,
        ...(font ? { "text-font": font as string[] } : {}),
      },
      paint: {
        "text-color": day ? "#1d2733" : "#e8eef5",
        "text-halo-color": day ? "#ffffff" : "#060a11",
        "text-halo-width": 1.8,
      },
    });
  } catch {
    /* the area names are a nice to have */
  }
}

/** Alerts follow the street they land on. Off: the flying lines are the look people asked for. */
const USE_ROADS = false;

const TERRAIN =
  "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const TERRAIN_CREDIT =
  '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain Tiles</a> by Mapzen, on AWS Open Data';
// The headlines move to the next case this often (or when Thandi finishes speaking).
const CAPTION_MS = 9000;
/** Stops for the camera tour over greater Johannesburg: real places, for the camera only. */
const JHB_TOUR = [
  { name: "Johannesburg CBD", lat: -26.2041, lng: 28.0473 },
  { name: "Rosebank", lat: -26.1458, lng: 28.0436 },
  { name: "Sandton", lat: -26.1076, lng: 28.0567 },
  { name: "Midrand", lat: -25.9992, lng: 28.1263 },
  { name: "Fourways", lat: -26.0167, lng: 28.0067 },
  { name: "Muldersdrift", lat: -26.0456, lng: 27.8506 },
  { name: "Randburg", lat: -26.0936, lng: 27.9986 },
  { name: "Soweto", lat: -26.2485, lng: 27.854 },
  { name: "Kempton Park", lat: -26.1, lng: 28.233 },
];
// The featured attack: the camera settles first, then one bright line flies in and strikes.
const SETTLE = 1700;
const FEATURE_FLY = 2300;
const PILLAR_M = 1600;
const CITY_PITCH = 55;

const STOPPED: [number, number, number] = [47, 214, 198];
const THROUGH: [number, number, number] = [255, 74, 61];

type RGB = [number, number, number];


/** A short two note sting before a critical finding is read, only once sound is on. */
function sting() {
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [0, 0.16].forEach((at, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "triangle";
      o.frequency.value = i ? 660 : 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.22);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + at);
      o.stop(ctx.currentTime + at + 0.25);
    });
    window.setTimeout(() => ctx.close(), 800);
  } catch {
    /* no sound is fine */
  }
}
/** A phone screen gets a little more of the city at once. */
const cityZoom = () =>
  CITY_ZOOM -
  (typeof window !== "undefined" && window.innerWidth < 720 ? 0.6 : 0);
// Severity colours, the same scale as the desk: critical red, high orange, medium yellow, low teal.
// A flaw that got through is always red, whatever its score.
const SEV_RGB: Record<string, RGB> = {
  critical: [255, 74, 61],
  high: [255, 138, 31],
  medium: [255, 210, 63],
};
// Day mode sits on a light sand base, so the same scale runs deeper and stronger there.
const SEV_RGB_DAY: Record<string, RGB> = {
  critical: [192, 21, 12],
  high: [209, 77, 0],
  medium: [168, 116, 0],
};
const STOPPED_DAY: RGB = [11, 106, 140];
const dayTheme = () => typeof document !== "undefined" && document.documentElement.dataset.theme === "day";
const NEWS_RGB: RGB = [64, 196, 120];
const NEWS_RGB_DAY: RGB = [18, 128, 70];
/** The dot class for an alert: news gets its own colour so it never reads as a blocked attack. */
const sevClass = (s: Shot) => (s.kind === "headline" ? (s.news?.scope === "global" ? "news" : "sa") : (s.severity ?? "blocked"));
const colourOf = (s: Shot): RGB => {
  const d = dayTheme();
  if (s.kind === "headline") return d ? NEWS_RGB_DAY : NEWS_RGB;
  if (s.outcome === "through") return d ? SEV_RGB_DAY.critical : THROUGH;
  return (s.severity && (d ? SEV_RGB_DAY : SEV_RGB)[s.severity]) || (d ? STOPPED_DAY : STOPPED);
};

/** How serious an alert is, for the colour of the spot it lands on: through, critical, high, medium, news. */
const alertRank = (s: Shot) =>
  s.kind === "headline" ? 0 : s.outcome === "through" ? 5 : s.severity === "critical" ? 4 : s.severity === "high" ? 3 : s.severity === "medium" ? 2 : 1;
/** Alerts landing within about 100 m of each other share one spot. */
const spotKey = (s: Shot) => `${s.land.lng.toFixed(3)},${s.land.lat.toFixed(3)}`;

/** Everything the overlay draws at one moment of the volley. */
/** The pin's words, short enough for a phone: where it is, or that it is shown here for display. */
function pinShort(label: string): string {
  if (/pinned in .+ for display only$/.test(label)) return "Shown here for display";
  const m = label.match(/^(.+?), the story names the province/);
  if (m) return `${m[1]}, province only`;
  const cut = label.split(",")[0];
  return cut.length > 34 ? `${cut.slice(0, 32)}…` : cut;
}

/** Small line icons for the city view's slim bottom bar. */
function BarIcon({ name }: { name: "play" | "pause" | "sound" | "mute" | "next" | "up" | "down" }) {
  const d: Record<string, string> = {
    play: "M8 5v14l11-7z",
    pause: "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z",
    sound: "M4 9v6h4l5 4V5L8 9zM16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12",
    mute: "M4 9v6h4l5 4V5L8 9zM16.5 9.5l5 5M21.5 9.5l-5 5",
    next: "M6 5l9 7-9 7zM16.5 5H19v14h-2.5z",
    up: "M6 15l6-6 6 6",
    down: "M6 9l6 6 6-6",
  };
  const filled = name === "play" || name === "pause" || name === "next";
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="20" height="20" className="bar-ico">
      <path d={d[name]} fill={filled ? "currentColor" : "none"} stroke={filled ? "none" : "currentColor"} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function frame(
  shots: Shot[],
  paths: [number, number, number][][],
  t: number,
  still: boolean,
  feat = -1,
  ft: number | null = null,
) {
  const trails: {
    path: [number, number, number][];
    color: [number, number, number, number];
    width: number;
  }[] = [];
  const heads: { p: [number, number, number]; c: RGB; r?: number }[] = [];
  const rings: {
    p: [number, number, number];
    r: number;
    a: number;
    c: RGB;
    w: number;
  }[] = [];
  const flashes: {
    p: [number, number, number];
    r: number;
    a: number;
    c: RGB;
  }[] = [];
  // With one attack featured, the rest of the volley steps back so the eye goes to it.
  const dim = feat >= 0 ? 0.35 : 1;
  shots.forEach((s, i) => {
    const path = paths[i];
    const c = colourOf(s);
    const end = path[path.length - 1];
    if (i === feat) return;
    // A headline is a pin that pulses where the story names; a story with no place here is not drawn.
    // Background noise: one quiet ring at the city's edge, no lines.
    if (s.kind === "noise") {
      rings.push({ p: end, r: 220, a: 90 * dim, c, w: 1 });
      return;
    }
    if (s.kind === "headline") {
      if (!s.mapped) return;
      const u = still ? 0.5 : (((t / 3200 + i * 0.21) % 1) + 1) % 1;
      rings.push({ p: end, r: 60 + u * 420, a: 200 * (1 - u) * dim, c, w: 2 });
      rings.push({ p: end, r: 55, a: 220 * dim, c, w: 3 });
      return;
    }
    // Every alert reads as an alert: a bright comet runs in along its path from where it came from,
    // lands, and an impact ripple spreads from the spot. Each one has its own rhythm, so the
    // screen is never a swarm and never still. A small steady ring marks the place between hits.
    const big = s.outcome === "through";
    const CYCLE = 7000;
    const u = still ? 0.5 : (((t / CYCLE + i * 0.173) % 1) + 1) % 1;
    const FLY_PART = 0.4;
    if (u < FLY_PART) {
      const f = 1 - Math.pow(1 - u / FLY_PART, 2);
      const head = Math.max(1, Math.round((path.length - 1) * f));
      const tail = Math.max(0, head - Math.round(path.length * 0.35));
      trails.push({ path: path.slice(tail, head + 1), color: [...c, Math.round(235 * dim)], width: big ? 5 : 4 });
      trails.push({ path: path.slice(tail, head + 1), color: [...c, Math.round(60 * dim)], width: big ? 16 : 12 });
      heads.push({ p: path[head], c, r: big ? 11 : 9 });
      heads.push({ p: path[head], c: [255, 255, 255], r: 4 });
    } else {
      const k = Math.min(1, (u - FLY_PART) / 0.35);
      if (k < 1) {
        rings.push({ p: end, r: 40 + k * (big ? 520 : 340), a: 230 * (1 - k) * dim, c, w: big ? 3 : 2 });
        rings.push({ p: end, r: 20 + k * (big ? 260 : 170), a: 200 * (1 - k) * dim, c, w: 2 });
      }
      if (k < 0.25) flashes.push({ p: end, r: 70 + k * 300, a: 150 * (1 - k * 4) * dim, c });
    }
    rings.push({ p: end, r: big ? 60 : 40, a: 150 * dim, c, w: 2 });
  });
  // The featured attack: a wide glowing line that runs in once, strikes, and leaves a beam of light
  // standing over the place it hit, with a shockwave that keeps pulsing until the next headline.
  const glow: {
    path: [number, number, number][];
    color: [number, number, number, number];
    width: number;
  }[] = [];
  if (feat >= 0 && shots[feat] && (shots[feat].kind !== "headline" || shots[feat].mapped)) {
    const s = shots[feat];
    const path = paths[feat];
    const c = colourOf(s);
    const end = path[path.length - 1];
    const pillar: [number, number, number][] = [
      [end[0], end[1], 0],
      [end[0], end[1], PILLAR_M],
    ];
    if (still || ft == null) {
      glow.push({ path, color: [...c, 200], width: 4 });
      glow.push({ path: pillar, color: [...c, 150], width: 5 });
    } else if (ft >= 0 && ft < FEATURE_FLY) {
      const f = 1 - Math.pow(1 - ft / FEATURE_FLY, 2);
      const head = Math.max(1, Math.round((path.length - 1) * f));
      glow.push({
        path: path.slice(0, head + 1),
        color: [...c, 45],
        width: 16,
      });
      glow.push({
        path: path.slice(
          Math.max(0, head - Math.round(path.length * 0.5)),
          head + 1,
        ),
        color: [...c, 255],
        width: 5,
      });
      heads.push({ p: path[head], c, r: 10 });
      heads.push({ p: path[head], c: [255, 255, 255], r: 4 });
    } else if (ft >= FEATURE_FLY) {
      const since = ft - FEATURE_FLY;
      glow.push({ path, color: [...c, 70], width: 3 });
      const rise = Math.min(1, since / 500);
      const top: [number, number, number] = [end[0], end[1], PILLAR_M * rise];
      glow.push({ path: [pillar[0], top], color: [...c, 60], width: 22 });
      glow.push({
        path: [pillar[0], top],
        color: [255, 255, 255, 230],
        width: 3,
      });
      if (since < 260) heads.push({ p: end, c: [255, 255, 255], r: 9 });
      if (since < 600)
        flashes.push({
          p: end,
          r: 80 + (since / 600) * 520,
          a: 230 * (1 - since / 600),
          c,
        });
      for (const lag of [0, 550, 1100]) {
        const r = ((((since - lag) % 1650) + 1650) % 1650) / 1650;
        if (since >= lag)
          rings.push({
            p: [end[0], end[1], 0],
            r: 40 + r * 900,
            a: 230 * (1 - r),
            c,
            w: 3,
          });
      }
    }
  }
  return { trails: [...trails, ...glow], heads, rings, flashes };
}

/** Unnamed skyline towers (heights are rough) so Johannesburg and Durban read as cities at night. */
const SKYLINE: Record<string, [number, number, number][]> = {
  jhb: [
    [28.0494, -26.2054, 223],
    [28.0449, -26.1932, 270],
    [28.064, -26.1953, 173],
    [28.047, -26.204, 150],
    [28.0432, -26.2012, 120],
    [28.0515, -26.2075, 110],
    [28.04, -26.203, 95],
    [28.056, -26.2, 100],
    [28.0385, -26.2068, 85],
  ],
  dbn: [
    [31.0275, -29.853, 140],
    [31.0235, -29.8575, 110],
    [31.0198, -29.861, 95],
    [31.0312, -29.862, 125],
    [31.0255, -29.8505, 100],
    [31.0215, -29.8545, 85],
    [31.034, -29.857, 90],
  ],
};

function skyline(cityId: string) {
  const list = SKYLINE[cityId] ?? [];
  return {
    type: "FeatureCollection" as const,
    features: list.map(([lng, lat, height], i) => ({
      type: "Feature" as const,
      properties: { height },
      geometry: {
        type: "Polygon" as const,
        coordinates: [footprint({ lat, lng } as Parameters<typeof footprint>[0], 38 + (i % 3) * 8)],
      },
    })),
  };
}

function glowPoints(city: City) {
  const pts: [number, number][] = [
    ...(SKYLINE[city.id] ?? []).map(([lng, lat]) => [lng, lat] as [number, number]),
    ...city.buildings.map((b) => [b.lng, b.lat] as [number, number]),
  ];
  return {
    type: "FeatureCollection" as const,
    features: pts.map(([lng, lat]) => ({
      type: "Feature" as const,
      properties: {},
      geometry: { type: "Point" as const, coordinates: [lng, lat] },
    })),
  };
}

/** The map follows South African time: light from 06:00 to 18:00, dark after. */
function autoTheme(): "day" | "night" {
  // The map follows the site's own day and night mode, which itself follows the clock until chosen.
  if (typeof document !== "undefined") {
    const t = document.documentElement.dataset.theme;
    if (t === "day" || t === "night") return t;
  }
  try {
    const h = Number(
      new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Johannesburg", hour: "2-digit", hour12: false }).format(new Date()),
    );
    return h >= 6 && h < 18 ? "day" : "night";
  } catch {
    return "night";
  }
}

/** A time as "11 Dec, 13:13 SAST". */
function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  return `${f.format(d).replace(",", ",")} SAST`;
}

function towers(city: City, hit: Record<string, Shot["outcome"]>) {
  return {
    type: "FeatureCollection" as const,
    features: city.buildings.map((bld) => ({
      type: "Feature" as const,
      properties: {
        id: bld.id,
        height: bld.height,
        through: hit[bld.id] === "through" ? 1 : 0,
      },
      geometry: { type: "Polygon" as const, coordinates: [footprint(bld, 90)] },
    })),
  };
}

export default function CityView({
  arcs,
  events,
  techniques,
  onGlobe,
  followId,
  withDesk = false,
  soc = null,
  desk = null,
}: {
  arcs: Arc[];
  events: ThreatEvent[];
  techniques?: Record<string, string>;
  onGlobe: () => void;
  /** The finding the desk is reading now: the city flies to it. */
  followId?: string | null;
  /** The globe's live desk (headlines, ticker, every agent's voice) runs over the city. */
  withDesk?: boolean;
  soc?: Soc | null;
  desk?: Desk | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  // The intro opens on a different city each day; the city view itself starts on Johannesburg.
  const [cityId, setCityId] = useState(() => (withDesk ? cityOfTheDay().id : CITIES[0].id));
  const city = CITIES.find((c) => c.id === cityId) ?? CITIES[0];
  // The live news file, for the headline lane: refreshed every 15 minutes with the feeds.
  const [news, setNews] = useState<NewsItem[]>([]);
  useEffect(() => {
    let live = true;
    const get = () =>
      getLive<{ items?: NewsItem[] }>("/data/news.json", "news.json")
        .then((f) => live && setNews(Array.isArray(f?.items) ? f.items : []))
        .catch(() => undefined);
    get();
    const id = window.setInterval(get, 5 * 60_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);
  // Each alert's own conversation, written by Groq and checked by Mandla every 15 minutes (city_talk.json).
  const [talk, setTalk] = useState<CityTalk | null>(null);
  useEffect(() => {
    let live = true;
    const get = () =>
      getLive<{ talks?: CityTalk }>("/data/city_talk.json", "city_talk.json")
        .then((f) => live && setTalk(f?.talks && typeof f.talks === "object" ? f.talks : null))
        .catch(() => undefined);
    get();
    const id = window.setInterval(get, 5 * 60_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, []);
  const greeted = useRef(false);
  const heads = useMemo(() => rankHeadlines(news, events), [news, events]);
  // A new stamp each time fresh data arrives, so pins that only know their city move to new streets on
  // every poll (Ike, 29 Dec), while staying put between polls.
  const pollStamp = useMemo(() => String(Date.now()), [arcs, events]);
  const allShots = useMemo(
    () => cityAlerts(city, arcs, events, techniques, heads, pollStamp),
    [city, arcs, events, techniques, heads, pollStamp],
  );
  // A sector lens keeps only what tonight's data ties to that sector; "all" is the view for everyone.
  const [lensId, setLensId] = useState<string>("all");
  const lens = LENSES.find((l) => l.id === lensId) ?? null;
  const shots = useMemo(() => {
    if (!lens) return allShots;
    // Only the alert's own words count: the anchor names this city and its sector towers, which
    // would tie every alert to every sector.
    const kindOf: Record<string, string> = { banks: "bank", municipalities: "municipality" };
    return allShots.filter(
      (s) =>
        s.kind !== "noise" &&
        (lens.match.test(s.caption) || (s.kind === "flaw" && s.outcome === "through" && s.target.kind === kindOf[lens.id])),
    );
  }, [allShots, lens]);
  // South Africa's outline (with Lesotho inside it), so lines from abroad enter at the real border or coast.
  const [land, setLand] = useState<Land | null>(null);
  useEffect(() => {
    fetch("/geo/africa.json")
      .then((r) => (r.ok ? r.json() : null))
      .then(
        (
          fc: {
            features: {
              properties: { iso2: string };
              geometry: { type: string; coordinates: unknown };
            }[];
          } | null,
        ) => {
          if (!fc) return;
          const out: Land = [];
          for (const f of fc.features) {
            if (f.properties.iso2 !== "ZA" && f.properties.iso2 !== "LS")
              continue;
            const g = f.geometry;
            if (g.type === "Polygon") out.push(g.coordinates as Land[number]);
            else if (g.type === "MultiPolygon")
              out.push(...(g.coordinates as Land));
          }
          if (out.length) setLand(out);
        },
      )
      .catch(() => undefined);
  }, []);
  const paths = useMemo(
    () => shots.map((s) => shotPath(s, land)),
    [shots, land],
  );
  const [fi, setFi] = useState(0);
  // When the live desk moves to a finding, the city goes to the same one.
  useEffect(() => {
    if (!followId) return;
    const k = shots.findIndex((x) => x.eventId === followId);
    if (k >= 0) setFi(k);
  }, [followId, shots]);
  const [focus, setFocus] = useState<string | null>(null);
  // Africa or World view (Ike, 29 Dec: once pressed there was no way back to the city).
  const [wide, setWide] = useState<"africa" | "world" | null>(null);
  const focusIdRef = useRef<string | null>(null);
  focusIdRef.current = focus;
  const [playing, setPlaying] = useState(true);
  const manualPause = useRef(false);
  // The alerts keep moving on their own clock. Touching the map pauses only the camera tour; the
  // alerts stop only for the Pause button or reduced motion. (Tying them to the tour froze them.)
  const [alertsPaused, setAlertsPaused] = useState(false);

  const [listen, setListen] = useState(false);
  const [askCity, setAskCity] = useState(false);
  const [still, setStill] = useState(false);
  // The bottom bar stays one slim line; a tap on the headline opens the details and the rest of the controls.
  const [barOpen, setBarOpen] = useState(false);
  const alive = !alertsPaused && !still;
  const [ready, setReady] = useState(false);
  // The real road at each alert's location, found from the map's own street tiles once they are drawn.
  const roadsRef = useRef<Record<string, { path: [number, number, number][]; approach: [number, number, number][] }>>({});
  const findRoadsRef = useRef<() => void>(() => undefined);
  const [roadsV, setRoadsV] = useState(0);
  const shotsRef = useRef(shots);
  shotsRef.current = shots;
  // When you last moved the map yourself: nothing else moves the camera for 30 seconds after.
  const heldAt = useRef(0);
  const hotAt = useRef(0);
  const touchedAt = useRef(0);
  const [failed, setFailed] = useState(false);
  const [sat, setSat] = useState(false);
  const [theme, setTheme] = useState<"day" | "night">(autoTheme);
  const [styleVer, setStyleVer] = useState(0);
  // Day and night follow the clock until you press the button yourself.
  const manualTheme = useRef(false);
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!manualTheme.current) setTheme(autoTheme());
    }, 60_000);
    const mo = new MutationObserver(() => {
      if (!manualTheme.current) setTheme(autoTheme());
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => { clearInterval(id); mo.disconnect(); };
  }, []);
  const themeRef = useRef<"day" | "night">(theme);
  themeRef.current = theme;
  const loadedTheme = useRef<"day" | "night">(theme);
  // Headlines by default; the full briefing opens from the pin (or the Briefing button).
  const [brief, setBrief] = useState(false);
  // The agent desk starts folded on every screen, as one small button, so the map leads (Ike, 28
  // Dec: the desk panel was too long and covered the map). A tap opens it.
  const [deskOpen, setDeskOpen] = useState(false);
  // Opening the briefing folds the agent desk so the two never sit on top of each other; the desk
  // can still be opened again, and then the briefing gets shorter to make room.
  useEffect(() => {
    if (brief) setDeskOpen(false);
  }, [brief]);
  // The alert list folds into one small button, so it never covers the city.
  const [alertsOpen, setAlertsOpen] = useState(false);
  // Phones: the city, theme, motion, desk and alert controls fold into one Options panel.
  const [casesOpen, setCasesOpen] = useState(false);
  const [agentFocus, setAgentFocus] = useState<string | null>(null);
  const featStart = useRef<number | null>(null);
  const satRef = useRef(false);
  satRef.current = sat;
  const focused = focus ? shots.find((s) => s.id === focus) : undefined;
  const shot: Shot | undefined =
    focused ?? shots[fi % Math.max(1, shots.length)];

  const score = useMemo(() => {
    const seen = new Set<string>();
    let stopped = 0;
    let through = 0;
    for (const s of shots) {
      if (s.kind === "headline") continue;
      const key = s.id.replace(/-\d+$/, "");
      if (seen.has(key)) continue;
      seen.add(key);
      if (s.outcome === "through") through++;
      else stopped++;
    }
    return { stopped, through };
  }, [shots]);
  // The towers glow red when tonight's catalogue holds a flaw they run.
  const hit = useMemo(() => {
    const out: Record<string, Shot["outcome"]> = {};
    for (const s of shots)
      if (s.outcome === "through") out[s.target.id] = "through";
    return out;
  }, [shots]);
  // Ike's rule (21 Dec): an alert never lands on a dot of another colour. Each tower, and each
  // landing spot, takes the colour of the most serious alert that reaches it: red for a flaw that
  // got through, then critical, high, medium; green only where nothing but news lands.
  const towerTop = useMemo(() => {
    const out: Record<string, Shot> = {};
    for (const s of shots) {
      if (s.kind === "headline" || s.kind === "noise") continue;
      const had = out[s.target.id];
      if (!had || alertRank(s) > alertRank(had)) out[s.target.id] = s;
    }
    return out;
  }, [shots]);
  const spotTop = useMemo(() => {
    const out: Record<string, Shot> = {};
    for (const s of shots) {
      const k = spotKey(s);
      const had = out[k];
      if (!had || alertRank(s) > alertRank(had)) out[k] = s;
    }
    return out;
  }, [shots]);
  // The strip along the bottom (Ike, 29 Dec): the South African headlines always run across it, and
  // the red Breaking news label shows only when a South African finding, high or critical, is less
  // than six hours old. Those breaking items lead the strip.
  const breakingNow = useMemo(() => events.filter((e) => isBreakingFinding(e, Date.now())).slice(0, 3), [events]);
  const ticker = useMemo(() => {
    const finds = breakingNow.map((e) => ({
      id: e.id,
      sev: e.severity as string,
      text: e.title,
      src: e.source_name,
      url: safeSourceUrl(e.source_url),
      hot: true,
    }));
    const seenTitle = new Set(finds.map((f) => f.text.toLowerCase()));
    const stories = heads
      .filter((h) => h.sa && !seenTitle.has(h.title.toLowerCase()))
      .slice(0, 8)
      .map((h) => ({
        id: h.id,
        sev: "sa",
        text: h.title,
        src: h.outlet || "Source",
        url: h.url ? safeSourceUrl(h.url) : null,
        hot: false,
      }));
    return [...finds, ...stories];
  }, [breakingNow, heads]);
  // Thandi plays the city view's own explanation when she is tapped here.
  useEffect(() => {
    if (withDesk) return;
    return registerScreen("city");
  }, [withDesk]);

  const kase = shot?.eventId
    ? (soc?.cases.find((c) => c.event_id === shot.eventId) ?? null)
    : null;
  const checked = shot?.eventId
    ? (events.find((e) => e.id === shot.eventId)?.checks ?? null)
    : null;
  const evRow = shot?.eventId ? (events.find((e) => e.id === shot.eventId) ?? null) : null;
  const published = shot?.news?.published ?? (evRow ? (evRow.first_seen ?? evRow.observed_at ?? null) : null);
  const pulled = kase?.opened_at ?? null;
  const evidence = shot?.eventId ? (events.find((e) => e.id === shot.eventId)?.evidence ?? null) : null;

  // Motion is on by default; pausing it is the visitor's choice, which is remembered on this device.
  useEffect(() => {
    let pick: string | null = null;
    try { pick = localStorage.getItem("tc-motion-v2"); } catch { /* */ }
    setStill(pick === "paused");
  }, []);
  // The menu's motion switch.
  useEffect(() => {
    const go = () => toggleMotion();
    window.addEventListener("tc-toggle-motion", go);
    return () => window.removeEventListener("tc-toggle-motion", go);
  });
  const toggleMotion = () =>
    setStill((s) => {
      try { localStorage.setItem("tc-motion-v2", s ? "on" : "paused"); } catch { /* */ }
      return !s;
    });

  // If the map has not drawn within 15 seconds, or the renderer throws outside React, say so plainly.
  useEffect(() => {
    if (ready || failed) return;
    const t = window.setTimeout(() => setFailed(true), 15000);
    return () => clearTimeout(t);
  }, [ready, failed]);
  useEffect(() => {
    const onErr = (e: ErrorEvent) => {
      const where = `${e.filename ?? ""} ${e.message ?? ""}`;
      if (/maplibre|deck|luma|webgl/i.test(where)) {
        console.error(
          "[threat-city] city view renderer error",
          e.error ?? e.message,
        );
        setFailed(true);
      }
    };
    window.addEventListener("error", onErr);
    return () => window.removeEventListener("error", onErr);
  }, []);

  // The map, once.
  useEffect(() => {
    if (!box.current) return;
    // deck.gl and the 3D buildings need WebGL2; older phones get the plain message instead of a black screen.
    if (!document.createElement("canvas").getContext("webgl2")) {
      setFailed(true);
      return;
    }
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: box.current,
        style: themeRef.current === "day" ? STYLE_FALLBACK : STYLE_DARK,
        center: city.center,
        // The intro opens high over the city and swoops down into its orbit.
        zoom: withDesk ? cityZoom() - 2.4 : cityZoom(),
        pitch: withDesk ? 10 : CITY_PITCH,
        bearing: withDesk ? city.bearing - 70 : city.bearing,
        maxPitch: 78,
        maxZoom: 19,
        // Africa only (Ike, 23 Dec): the camera can't drift off the continent or into repeated copies
        // of the world, so every view stays on African ground.
        maxBounds: [[-26, -40], [64, 40]],
        renderWorldCopies: false,
        attributionControl: {
          compact: true,
          customAttribution: TERRAIN_CREDIT,
        },
        // Tiles appear the moment they arrive, without a fade.
        fadeDuration: 0,
        // A phone screen draws up to nine times the pixels at full sharpness; one and a half times is
        // sharp enough for a map and much quicker to draw.
        pixelRatio: Math.min(window.devicePixelRatio || 1, window.innerWidth < 720 ? 1.5 : 2),
      });
    } catch {
      setFailed(true);
      return;
    }
    mapRef.current = m;
    // While you drag, zoom or rotate, nothing else moves the camera. Autoplay resumes after 30 seconds
    // of leaving it alone, unless you paused it yourself.
    let resume: number | undefined;
    const hold = (e: { originalEvent?: unknown }) => {
      if (!e.originalEvent) return;
      heldAt.current = Date.now();
      touchedAt.current = Date.now();
      // No map.stop() here: it resets the gesture that is starting and kills the drag after a few
      // pixels. Your own drag, zoom or rotate already interrupts any camera glide by itself.
      setPlaying(false);
      window.clearTimeout(resume);
      resume = window.setTimeout(() => {
        if (!manualPause.current) setPlaying(true);
      }, 30000);
    };
    m.dragPan.enable({ linearity: 0.2, deceleration: 2200, maxSpeed: 2800 });
    m.dragRotate.enable();
    m.setMinZoom(1);
    m.touchZoomRotate.enable();
    m.on("dragstart", hold);
    m.on("moveend", () => {
      if (Date.now() - heldAt.current < 1000) heldAt.current = Date.now();
    });
    m.on("zoomstart", hold);
    // A click on a town or area name flies the camera there.
    const placeLayers = () =>
      (m.getStyle().layers ?? [])
        .filter((l) => l.id === AREA_LAYER || (l.type === "symbol" && (l as { "source-layer"?: string })["source-layer"] === "place"))
        .map((l) => l.id);
    m.on("click", (e) => {
      const ids = placeLayers().filter((id) => m.getLayer(id));
      if (!ids.length) return;
      const f = m.queryRenderedFeatures(e.point, { layers: ids })[0];
      if (!f || f.geometry.type !== "Point") return;
      const [lng, lat] = f.geometry.coordinates as [number, number];
      heldAt.current = Date.now();
      touchedAt.current = Date.now();
      setPlaying(false);
      m.flyTo({ center: [lng, lat], zoom: Math.max(m.getZoom() + 1.5, 13.2), duration: 2200, curve: 1.2, essential: true });
    });
    m.on("mousemove", (e) => {
      const ids = placeLayers().filter((id) => m.getLayer(id));
      const hit = ids.length ? m.queryRenderedFeatures(e.point, { layers: ids }).length > 0 : false;
      m.getCanvas().style.cursor = hit ? "pointer" : "";
    });
    m.on("rotatestart", hold);
    m.on("pitchstart", hold);
    // Alerts run along the street where they happen: look up the nearest road under each landing.
    const findRoads = () => {
      if (!USE_ROADS || !m.isStyleLoaded()) return;
      const layers = (m.getStyle().layers ?? [])
        .filter((l) => {
          const sl = (l as { "source-layer"?: string })["source-layer"];
          return sl === "transportation" && l.type === "line" && !/rail|ferry|path|pedestrian|aerial|casing|track|steps/i.test(l.id);
        })
        .map((l) => l.id);
      if (!layers.length) return;
      let added = false;
      for (const sh of shotsRef.current) {
        if (roadsRef.current[sh.id]) continue;
        const { lng, lat } = sh.land;
        const px = m.project([lng, lat]);
        const cv = m.getCanvas();
        if (px.x < 0 || px.y < 0 || px.x > cv.clientWidth || px.y > cv.clientHeight) continue;
        const R = 120;
        const fs = m.queryRenderedFeatures(
          [
            [px.x - R, px.y - R],
            [px.x + R, px.y + R],
          ],
          { layers },
        );
        const kx = 111_320 * Math.cos((lat * Math.PI) / 180);
        const ky = 110_574;
        let best: { line: [number, number][]; k: number; d: number } | null = null;
        for (const f of fs) {
          const g = f.geometry;
          const lines: [number, number][][] =
            g.type === "LineString" ? [g.coordinates as [number, number][]] : g.type === "MultiLineString" ? (g.coordinates as [number, number][][]) : [];
          for (const line of lines) {
            line.forEach((pt, k) => {
              const d = Math.hypot((pt[0] - lng) * kx, (pt[1] - lat) * ky);
              if (!best || d < best.d) best = { line, k, d };
            });
          }
        }
        const b = best as { line: [number, number][]; k: number; d: number } | null;
        if (!b || b.d > 600) continue;
        // About 1.2 km of that road each way from the spot, clipped so a long straight stretch cannot run away.
        const LIM = 1200;
        const walk = (dir: 1 | -1) => {
          const out: [number, number][] = [];
          let acc = 0;
          for (let i = b.k + dir; i >= 0 && i < b.line.length && acc < LIM; i += dir) {
            const a = b.line[i - dir];
            const c2 = b.line[i];
            const seg = Math.hypot((c2[0] - a[0]) * kx, (c2[1] - a[1]) * ky);
            if (acc + seg > LIM) {
              const u = (LIM - acc) / seg;
              out.push([a[0] + (c2[0] - a[0]) * u, a[1] + (c2[1] - a[1]) * u]);
              break;
            }
            acc += seg;
            out.push([c2[0], c2[1]]);
          }
          return out;
        };
        const here = b.line[b.k] as [number, number];
        const before = walk(-1).reverse();
        const after = walk(1);
        const approachPts: [number, number][] = [...before, here];
        const fullPts: [number, number][] = [...before, here, ...after];
        if (fullPts.length >= 2 && approachPts.length >= 2) {
          roadsRef.current[sh.id] = { path: resample(fullPts, 80), approach: resample(approachPts, 90) };
          added = true;
        }
      }
      if (added) setRoadsV((v) => v + 1);
    };
    findRoadsRef.current = findRoads;
    m.on("idle", findRoads);
    let fellBack = false;
    m.on("error", () => {
      if (!fellBack && !m.isStyleLoaded()) {
        fellBack = true;
        m.setStyle(STYLE_FALLBACK);
      }
    });
    m.on("style.load", () => {
      const day = themeRef.current === "day";
      if (day) dayPaint(m);
      else nightPaint(m);
      addSatellite(m);
      showSatellite(m, false);
      addBuildings(m, day);
      naturalLook(m, day);
      mainAreas(m, day);
      // Hills and height colours load after the streets have drawn, so the map shows first and the
      // relief fills in a moment later (Ike, 28 Dec: the map took too long to appear).
      m.once("idle", () => {
        try {
          if (!m.getSource("tc-dem")) {
            m.addSource("tc-dem", {
              type: "raster-dem",
              tiles: [TERRAIN],
              encoding: "terrarium",
              tileSize: 256,
              maxzoom: 12,
            });
            const beforeId = (m.getStyle().layers ?? []).find((l: { type: string }) => l.type === "line")?.id;
            // Colour by height first (lowland green, highveld tan, high ground pale), so ridges and
            // valleys read as land and not only as grey shade.
            try {
              m.addLayer(
                {
                  id: "tc-relief-colour",
                  type: "color-relief",
                  source: "tc-dem",
                  paint: {
                    "color-relief-opacity": day ? 0 : 0.5,
                    "color-relief-color": [
                      "interpolate",
                      ["linear"],
                      ["elevation"],
                      ...(day
                        ? [0, "#cfe5c6", 500, "#d8e7c6", 1000, "#e6e8c8", 1500, "#efe4c4", 2000, "#ecd8bb", 2600, "#e2cdbd", 3300, "#f5f2ef"]
                        : [0, "#0b1e17", 500, "#10241a", 1000, "#182a1c", 1500, "#222a1e", 2000, "#2d2a22", 2600, "#3a342f", 3300, "#4a4748"]),
                    ],
                  },
                } as unknown as maplibregl.LayerSpecification,
                beforeId,
              );
            } catch {
              /* colour relief needs a newer renderer */
            }
            m.addLayer(
              {
                id: "tc-hillshade",
                type: "hillshade",
                source: "tc-dem",
                paint: {
                  "hillshade-shadow-color": day ? "#5f7088" : "#04070c",
                  "hillshade-highlight-color": day ? "#d9e0e8" : "#2a3a52",
                  "hillshade-accent-color": day ? "#7d8ea6" : "#06101a",
                  "hillshade-exaggeration": 0.6,
                  ...({ "hillshade-method": "multidirectional" } as object),
                },
              },
              beforeId,
            );
          }
        } catch {
          /* terrain is a nice to have */
        }
      });
      if (!m.getSource("tc-targets")) {
        m.addSource("tc-targets", { type: "geojson", data: towers(city, {}) });
        m.addLayer({
          id: "tc-targets",
          type: "fill-extrusion",
          source: "tc-targets",
          paint: {
            "fill-extrusion-color": [
              "case",
              ["==", ["get", "through"], 1],
              "#7a2233",
              "#1f5b78",
            ],
            "fill-extrusion-height": ["get", "height"],
            "fill-extrusion-opacity": 0.95,
            "fill-extrusion-vertical-gradient": true,
          },
        });
      }
      try {
        if (!m.getSource("tc-skyline")) {
          m.addSource("tc-skyline", { type: "geojson", data: skyline("none") });
          m.addSource("tc-glow", { type: "geojson", data: glowPoints({ id: "none", buildings: [] } as unknown as City) });
          m.addLayer({
            id: "tc-glow",
            type: "circle",
            source: "tc-glow",
            paint: {
              "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 14, 16, 70],
              "circle-color": "#ffb84d",
              "circle-blur": 1,
              "circle-opacity": day ? 0 : 0.34,
            },
          });
          m.addLayer({
            id: "tc-skyline",
            type: "fill-extrusion",
            source: "tc-skyline",
            paint: {
              "fill-extrusion-color": day ? "#9fb0c6" : "#3a5073",
              "fill-extrusion-height": ["get", "height"],
              "fill-extrusion-opacity": 0.92,
              "fill-extrusion-vertical-gradient": true,
            },
          });
        }
      } catch {
        /* skyline is a nice to have */
      }
      try {
        m.setSky?.({
          "sky-color": "#060a11",
          "horizon-color": "#0d1a2b",
          "fog-color": "#060a11",
          "horizon-fog-blend": 0.6,
          "sky-horizon-blend": 0.5,
        });
      } catch {
        /* older renderer */
      }
      setReady(true);
      setStyleVer((v) => v + 1);
    });
    try {
      // Drawn on its own canvas above the map: interleaved mode shares the map's WebGL context and is the riskier path.
      const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
      m.addControl(overlay);
      overlayRef.current = overlay;
    } catch (err) {
      console.error("[threat-city] attack lines could not start", err);
    }
    m.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      "bottom-right",
    );
    return () => {
      window.clearTimeout(resume);
      overlayRef.current = null;
      m.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Out to the whole country or the whole world, and back. The camera stays where you put it.
  const goWide = useCallback(
    (where: "africa" | "world") => {
      const m = mapRef.current;
      if (!m) return;
      heldAt.current = Date.now() + 60 * 60 * 1000;
      touchedAt.current = Date.now();
      setPlaying(false);
      setWide(where);
      m.flyTo({
        center: where === "africa" ? [24.5, -29] : [15, 12],
        zoom: where === "africa" ? 4.9 : 1.6,
        pitch: 0,
        bearing: 0,
        duration: still ? 0 : 2800,
        curve: 1.2,
        essential: true,
      });
    },
    [still],
  );

  const backToCity = useCallback(() => {
    stopSpeaking();
    setBrief(false);
    heldAt.current = 0;
    setFocus(null);
    setWide(null);
    mapRef.current?.flyTo({
      center: city.center,
      zoom: cityZoom(),
      pitch: CITY_PITCH,
      bearing: city.bearing,
      duration: still ? 0 : 2200,
      curve: 1.05,
    });
  }, [city, still]);

  // A new city: fly there and refresh the towers.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    setFocus(null);
    heldAt.current = 0;
    setFi(0);
    // The intro moves its own camera (the swoop and the orbit below).
    if (withDesk) return;
    if (!manualPause.current) setPlaying(true);
    m.flyTo({
      center: city.center,
      zoom: cityZoom(),
      bearing: city.bearing,
      pitch: CITY_PITCH,
      duration: still ? 0 : 2400,
      curve: 1.05,
    });
    setFi(0);
    // Only a different city moves the camera. Fresh incident data must never pull it back.
  }, [city.id, ready, still]);

  useEffect(() => {
    const m = mapRef.current;
    if (m && ready) showSatellite(m, sat);
  }, [sat, ready]);

  // Johannesburg and Durban sit on gentler ground than Cape Town, so give their relief more
  // weight: stronger shading, and a little lift on the terrain so the ridges read at night.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const relief: Record<string, { shade: number; lift: number }> = {
      jhb: { shade: 0.8, lift: 0 },
      dbn: { shade: 0.8, lift: 0 },
      cpt: { shade: 0.65, lift: 0 },
    };
    // Mountains and valleys read through shading alone. A lifted 3D terrain would pull the map up
    // and away from the alert lines drawn on top of it, so the ground stays flat.
    const base = relief[city.id] ?? relief.cpt;
    const shade = theme === "day" ? Math.min(0.5, base.shade) : base.shade;
    try {
      if (m.getLayer("tc-hillshade")) {
        m.setPaintProperty("tc-hillshade", "hillshade-exaggeration", shade);
        m.setPaintProperty("tc-hillshade", "hillshade-shadow-color", theme === "day" ? "#6f7f95" : "#04070c");
        m.setPaintProperty("tc-hillshade", "hillshade-highlight-color", theme === "day" ? "#d9e0e8" : "#2a3a52");
      }
      m.setTerrain(null);
    } catch {
      /* terrain is a nice to have */
    }
  }, [city.id, ready, styleVer, theme]);

  // Day and night: swap the base style; the style.load handler repaints and re-adds our layers.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || loadedTheme.current === theme) return;
    loadedTheme.current = theme;
    m.setStyle(theme === "day" ? STYLE_FALLBACK : STYLE_DARK);
  }, [theme, ready]);

  // The skyline, its glow and the towers follow the city (and survive a style swap).
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    (m.getSource("tc-skyline") as maplibregl.GeoJSONSource | undefined)?.setData(skyline(city.id));
    (m.getSource("tc-glow") as maplibregl.GeoJSONSource | undefined)?.setData(glowPoints(city));
    (m.getSource("tc-targets") as maplibregl.GeoJSONSource | undefined)?.setData(towers(city, hit));
  }, [city, hit, ready, styleVer]);

  useEffect(() => {
    const m = mapRef.current;
    if (m && ready) showSatellite(m, sat);
  }, [styleVer]);

  // One case, close up: fly down to street level where it landed.
  const flyIn = useCallback(
    (s: Shot) => {
      unlockSpeech();
      setListen(false);
      setFocus(s.id);
      const m = mapRef.current;
      if (!m) return;
      m.stop();
      // A headline opens its briefing; it flies to the place only when the story names one here.
      if (s.kind === "headline") {
        setBrief(true);
        if (s.mapped)
          m.flyTo({ center: [s.land.lng, s.land.lat], zoom: 12.4, pitch: 55, duration: still ? 0 : 2600, essential: true });
        return;
      }
      m.flyTo({
        center: [s.land.lng, s.land.lat],
        zoom: satRef.current
          ? hasEsri()
            ? STREET_ZOOM - 0.6
            : SAT_STREET_ZOOM
          : STREET_ZOOM,
        pitch: 72,
        bearing: m.getBearing() + 25,
        duration: still ? 0 : 3200,
        curve: 1.05,
        essential: true,
      });
    },
    [still],
  );
  const flyInRef = useRef(flyIn);
  flyInRef.current = flyIn;
  const openBrief = useCallback(() => setBrief(true), []);
  const openBriefRef = useRef(openBrief);
  openBriefRef.current = openBrief;

  // Each headline takes the camera to where it is happening: the real South African place when the
  // source gives one, else the spot in the city it hit. Then the attack flies in and strikes.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || !shot || focus) return;
    featStart.current = performance.now() + (still ? 0 : SETTLE);
    // The camera holds one continuous orbit over the city; alerts land in it, the camera never jumps.
    if (STEADY_HOVER) return;
    const land = paths[shots.indexOf(shot)]?.at(-1);
    const centre: [number, number] =
      shot.domestic && land
        ? [(shot.pin.lng + land[0]) / 2, (shot.pin.lat + land[1]) / 2]
        : [shot.pin.lng, shot.pin.lat];
    featStart.current = performance.now() + (still ? 0 : SETTLE);
    // Never take the camera back while you are moving it or looking at the wider map.
    if (Date.now() - heldAt.current < 30000 || m.getZoom() < 9) return;
    // Over Johannesburg the camera tours the city on its own; only a hotspot (critical, high, or a
    // flaw that got through) pulls it in, and it lingers there before the tour picks up again.
    // A headline with no place in this city is read over the city as it is; one that names a place goes there.
    if (shot.kind === "headline" && !shot.mapped) return;
    const hotspot = shot.kind === "headline" || shot.outcome === "through" || shot.severity === "critical" || shot.severity === "high";
    if (city.id === "jhb" && !hotspot) return;
    hotAt.current = Date.now();
    m.stop();
    // One steady camera: a gentle glide that never swings out and back in. Places that are not in
    // the city (a feed from elsewhere in South Africa) sit in a mid zoom, not a country-wide view.
    m.easeTo({
      center: centre,
      zoom: shot.domestic || shot.kind === "headline" ? 11.6 : cityZoom() + 0.5,
      pitch: 58,
      bearing: m.getBearing() + 6,
      duration: still ? 0 : SETTLE + 600,
      easing: (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
      essential: true,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shot?.id, ready]);

  // The briefing walks through tonight's cases; with Thandi on, it waits for her to finish.
  useEffect(() => {
    if (
      !shots.length ||
      !ready ||
      !playing ||
      focus ||
      listen ||
      brief ||
      (withDesk && followId)
    )
      return;
    const id = window.setTimeout(
      () => setFi((i) => (i + 1) % shots.length),
      CAPTION_MS,
    );
    return () => clearTimeout(id);
  }, [fi, shots.length, ready, playing, focus, listen, brief, withDesk, followId]);
  const run = useRef<number | undefined>(undefined);
  // Coming into the City view (Ike, 29 Dec: "it should give us this brief. And then it should go on into
  // telling us a headline"): Thandi gives the city brief once, then reads the first headline. The next
  // one still waits for a yes, as before.
  const briefed = useRef(false);
  useEffect(() => {
    const go = () => { if (!withDesk) setListen(true); };
    window.addEventListener("tc-city-brief-done", go);
    return () => window.removeEventListener("tc-city-brief-done", go);
  }, [withDesk]);
  const [soundOn, setSoundOn] = useState(false);
  useEffect(() => {
    const on = () => setSoundOn(true);
    if (speechUnlocked()) on();
    window.addEventListener("tc-voice-unlocked", on);
    return () => window.removeEventListener("tc-voice-unlocked", on);
  }, []);
  useEffect(() => {
    if (withDesk || briefed.current || !soundOn) return;
    briefed.current = true;
    const text = PAGES.find((p) => p.id === "city")?.text;
    if (!text) return;
    const t = window.setTimeout(() => {
      const mine = speakLines([{ text, voice: "anchor", agent: "Thandi", anyVoice: true }], () => undefined, () => { if (run.current === mine) setListen(true); });
      run.current = mine;
    }, 1200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withDesk, soundOn]);
  useEffect(() => {
    if (!listen || !shot) return;
    if (shot.severity === "critical") sting();
    // The same words the voice job records ahead (lib/cityVoice.ts), so they play at once.
    // The conversation plays only once every line of it has a recorded clip; until then the checked
    // template plays, which is always recorded, so the City view never goes quiet (Ike, 30 Dec).
    const said = cityBeats(shot, talk);
    const beats = said.every((b) => playableNow(b.text, b.agent)) ? said : cityBeats(shot);
    // Thandi greets once a visit, for the hour in South Africa (Ike, 30 Dec).
    if (!greeted.current) {
      greeted.current = true;
      beats.unshift({ text: greeting(), voice: "anchor", agent: "Thandi" });
    }
    // One alert at a time (Ike, 23 Dec: "without approval, don't read the next case"): at the end Thandi
    // asks whether to read the next alert, and the reel moves on only when the listener taps yes.
    setAskCity(false);
    const ask = () => {
      if (run.current !== mine || focus || brief || shots.length < 2) return;
      // The next alert's voices load while Thandi asks, so a yes starts it at once.
      const nx = shots[(fi + 1) % shots.length];
      if (nx) preloadCues([...cityBeats(nx, talk), ...cityBeats(nx)]);
      setAskCity(true);
      speakLines([{ text: NEXT_ALERT, voice: "anchor", agent: "Thandi" }], () => undefined, () => undefined);
    };
    const mine = speakLines(beats, () => undefined, ask);
    run.current = mine;
    // Some browsers never fire the end of speech: ask anyway, so the briefing cannot stall.
    const guard = window.setTimeout(ask, 45000);
    return () => {
      clearTimeout(guard);
      stopSpeaking(mine);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listen, shot?.id]);
  useEffect(() => () => stopSpeaking(run.current ?? -1), []);
  // While the briefing reads a case aloud, Thandi's hover explanations wait.
  useEffect(() => {
    setCaseReading(listen);
    return () => setCaseReading(false);
  }, [listen]);

  // Zoomed out, the map keeps moving by itself: a slow steady pan, which stops the moment you touch it.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || still) return;
    const id = window.setInterval(() => {
      if (m.isMoving() || m.getZoom() >= 7 || Date.now() - touchedAt.current < 6000) return;
      const c = m.getCenter();
      m.easeTo({ center: [c.lng + 14, c.lat], duration: 7000, easing: (x: number) => x, essential: true });
    }, 7200);
    return () => clearInterval(id);
  }, [ready, still]);

  // A slow, continuous tour while it plays. Over Johannesburg the camera glides between real parts
  // of the metro (the camera only: no finding is placed by this tour); elsewhere it turns slowly.
  // A hotspot takes the camera for a while, then the tour carries on from the nearest stop.
  // The intro: swoop down from high above, then hover over the whole metro. The camera circles a
  // ring around the middle of the city's real areas, looking across it, so every part of the city
  // passes under it, with a gentle breathing zoom. Nothing else moves the camera while it plays.
  // One steady hover, behind the desk and on the city view alike: after the swoop the camera circles
  // the metro at a constant slow speed, at one height and one tilt, with no breathing zoom and no
  // jumps. While you drag, zoom, rotate or open a place it stands still; when you let go it eases
  // back into the circle from wherever you left it, never snapping.
  const pauseRef = useRef(false);
  pauseRef.current = !!focus || (!withDesk && !playing);
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    const { centre } = metroSpan(city);
    // The camera glides along a loop through the city's real areas, looking ahead as it goes, so the
    // view travels across the city rather than turning on one spot. Alerts keep landing at their own
    // places while it moves.
    const route = glideRoute(city, 200);
    const STEP = 200;
    const LOOP = route.length * STEP;
    const SPEED = withDesk ? 0.45 : 0.75; // metres of ground per millisecond
    const AHEAD = 20; // look about 4 km ahead along the route
    const base = withDesk ? cityZoom() - 0.3 : cityZoom() + 0.4;
    const PITCH = 55;
    const pointAt = (dist: number): [number, number] => {
      const x = ((dist % LOOP) + LOOP) % LOOP / STEP;
      const i = Math.floor(x), f = x - i;
      const p = route[i % route.length], q = route[(i + 1) % route.length];
      return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
    };
    const headingAt = (dist: number) => {
      const p = pointAt(dist), q = pointAt(dist + AHEAD * STEP);
      return bearingTo(p[0], p[1], q[0], q[1]);
    };
    // Start on the part of the loop nearest the city centre.
    let dist = 0;
    let best = Infinity;
    route.forEach((p, i) => {
      const d = (p[0] - city.center[0]) ** 2 + (p[1] - city.center[1]) ** 2;
      if (d < best) { best = d; dist = i * STEP; }
    });
    if (still) {
      m.jumpTo({ center: centre, zoom: withDesk ? cityZoom() - 0.6 : cityZoom() - 0.2, pitch: 50, bearing: city.bearing });
      return;
    }
    const SWOOP = 5200;
    let bearing = headingAt(dist);
    m.easeTo({ center: pointAt(dist), zoom: base, pitch: PITCH, bearing, duration: SWOOP, easing: (t: number) => 1 - Math.pow(1 - t, 3), essential: true });
    let raf = 0;
    let last = 0;
    let held = false;
    let blend: { at: number; c: [number, number]; z: number; b: number; p: number } | null = null;
    const BLEND = 4000;
    const t0 = performance.now() + SWOOP;
    const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
    const hover = (now: number) => {
      raf = requestAnimationFrame(hover);
      if (now < t0) return;
      // Hands off while someone is moving the map or a place is open.
      if (Date.now() - heldAt.current < (withDesk ? 8000 : 30000) || pauseRef.current || m.isMoving() && held) {
        held = true;
        last = 0;
        return;
      }
      if (held) {
        held = false;
        // Pick the glide back up from the part of the loop nearest where you left the map.
        const c = m.getCenter();
        let bi = 0, bd = Infinity;
        route.forEach((p, i) => {
          const d = (p[0] - c.lng) ** 2 + (p[1] - c.lat) ** 2;
          if (d < bd) { bd = d; bi = i; }
        });
        dist = bi * STEP;
        bearing = m.getBearing();
        blend = { at: now, c: [c.lng, c.lat], z: m.getZoom(), b: m.getBearing(), p: m.getPitch() };
      }
      // Constant speed, measured in real time, so a slow frame never makes it lurch.
      const dt = last ? Math.min(50, now - last) : 16;
      last = now;
      dist += dt * SPEED;
      const want = headingAt(dist);
      // The heading eases towards the road ahead, so turns are wide and gentle.
      const turn = ((want - bearing + 540) % 360) - 180;
      bearing = (bearing + turn * (1 - Math.exp(-dt / 2600)) + 360) % 360;
      const target = pointAt(dist);
      if (blend) {
        const k = ease(Math.min(1, (now - blend.at) / BLEND));
        const db = ((bearing - blend.b + 540) % 360) - 180;
        m.jumpTo({
          center: [blend.c[0] + (target[0] - blend.c[0]) * k, blend.c[1] + (target[1] - blend.c[1]) * k],
          zoom: blend.z + (base - blend.z) * k,
          pitch: blend.p + (PITCH - blend.p) * k,
          bearing: blend.b + db * k,
        });
        if (k >= 1) blend = null;
        return;
      }
      m.jumpTo({ center: target, bearing, zoom: base, pitch: PITCH });
    };
    raf = requestAnimationFrame(hover);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, withDesk, still, cityId]);

  useEffect(() => {
    const m = mapRef.current;
    // Replaced by the steady hover above: this stop-start tour changed direction every 16 seconds.
    if (STEADY_HOVER || !m || !ready || still || !playing || focus || withDesk) return;
    let stop = 0;
    const id = window.setInterval(() => {
      if (m.isMoving() || Date.now() - heldAt.current < 30000 || Date.now() - hotAt.current < 20000) return;
      if (city.id === "jhb") {
        const c = m.getCenter();
        if (stop === 0) {
          // Start from the stop nearest the camera, so the tour never jumps across the city.
          let best = 0, d = Infinity;
          JHB_TOUR.forEach((p, i) => {
            const dd = (p.lng - c.lng) ** 2 + (p.lat - c.lat) ** 2;
            if (dd < d) { d = dd; best = i; }
          });
          stop = best;
        }
        stop = (stop + 1) % JHB_TOUR.length;
        const p = JHB_TOUR[stop];
        m.easeTo({ center: [p.lng, p.lat], zoom: cityZoom() + 0.2, pitch: 58, bearing: m.getBearing() + 8, duration: 15500, easing: (x: number) => x, essential: true });
      } else {
        m.easeTo({ bearing: m.getBearing() + 5, duration: 7800, easing: (x: number) => x });
      }
    }, 16000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, still, playing, cityId, focus]);

  // The volley, drawn straight to the overlay each frame (no React render per frame).
  const clock = useRef({ base: 0, at: 0 });
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !ready) return;
    const c = clock.current;
    const now = () =>
      alive ? c.base + (performance.now() - c.at) : c.base;
    c.at = performance.now();
    const pick = (info: PickingInfo) => {
      const o = info.object as { shot?: Shot; id?: string } | undefined;
      const s =
        o?.shot ??
        shots.find((x) => x.target.id === o?.id && x.outcome === "through") ??
        shots.find((x) => x.target.id === o?.id);
      if (s) flyInRef.current(s);
      return true;
    };
    const featured = shot;
    const focusedShot = focusIdRef.current ? shots.find((x) => x.id === focusIdRef.current) : undefined;
    const featIdx = featured ? shots.indexOf(featured) : -1;
    const openPin = () => {
      openBriefRef.current();
      return true;
    };
    const lands = shots.filter((s) => s.kind !== "headline" || s.mapped).map((s) => ({
      shot: s,
      p: [s.land.lng, s.land.lat, s.land.z] as [number, number, number],
    }));
    const draw = () => {
      const ft =
        featStart.current == null
          ? null
          : performance.now() - featStart.current;
      const fa = USE_ROADS && featured ? roadsRef.current[featured.id]?.approach : undefined;
      const drive = fa && featIdx >= 0 ? paths.map((pp, i) => (i === featIdx ? fa : pp)) : paths;
      const { trails, heads, rings, flashes } = frame(
        shots,
        drive,
        now(),
        still,
        featIdx,
        alive ? ft : null,
      );
      // Alerts that run along the real road at each location: a soft halo, a bright core and a runner.
      const tNow = performance.now();
      shots.forEach((sh, i) => {
        const road = roadsRef.current[sh.id]?.path;
        if (!road) return;
        const col = colourOf(sh);
        const dimR = featIdx >= 0 && i !== featIdx ? 0.6 : 1;
        trails.push({ path: road, color: [...col, Math.round(70 * dimR)], width: 16 });
        trails.push({ path: road, color: [...col, Math.round(235 * dimR)], width: 4 });
        if (i === featIdx && ft != null && ft >= 0 && ft < FEATURE_FLY) return;
        const u = still ? 0.5 : (((tNow / 3400 + i * 0.29) % 1) + 1) % 1;
        const at = Math.min(road.length - 1, Math.floor(u * (road.length - 1)));
        heads.push({ p: road[at], c: col, r: 11 });
        heads.push({ p: road[at], c: [255, 255, 255], r: 4 });
      });
      const pulse = still ? 0 : (performance.now() % 1600) / 1600;
      const pinC: RGB = featured ? colourOf(featured) : STOPPED;
      overlay.setProps({
        // A pointing hand over anything you can press, and a plain line saying what pressing does.
        getCursor: ({ isHovering }: { isHovering: boolean }) => (isHovering ? "pointer" : "grab"),
        getTooltip: (info: { object?: unknown; layer?: { id: string } | null }) => {
          if (!info.object || !info.layer) return null;
          const id = info.layer.id;
          const o = info.object as { shot?: Shot; name?: string };
          const what =
            id === "pin" || id === "pin-label"
              ? "Press to open the briefing"
              : o.shot
                ? `Press to open this alert: ${o.shot.caption.length > 70 ? `${o.shot.caption.slice(0, 68)}…` : o.shot.caption}`
                : o.name
                  ? `Press to open the alert at ${o.name}`
                  : "Press to open this alert";
          return {
            text: what,
            style: {
              background: "rgba(14, 9, 6, 0.92)",
              color: "#fff4e2",
              border: "1px solid rgba(250, 222, 170, 0.4)",
              borderRadius: "8px",
              padding: "6px 10px",
              fontSize: "12.5px",
              maxWidth: "280px",
            },
          };
        },
        layers: [
          new ScatterplotLayer({
            id: "shields",
            data: city.buildings,
            getPosition: (d) => [d.lng, d.lat, 0],
            getRadius: SHIELD_M,
            radiusUnits: "meters",
            radiusMinPixels: 12,
            stroked: true,
            filled: true,
            pickable: true,
            autoHighlight: true,
            highlightColor: [255, 255, 255, 90],
            onClick: pick,
            getFillColor: (d) =>
              towerTop[d.id] ? [...colourOf(towerTop[d.id]), 40] : [215, 220, 230, 18],
            getLineColor: (d) =>
              towerTop[d.id] ? [...colourOf(towerTop[d.id]), 200] : [215, 220, 230, 120],
            getLineWidth: 2,
            lineWidthUnits: "pixels",
            updateTriggers: { getFillColor: [towerTop], getLineColor: [towerTop] },
          }),
          new ScatterplotLayer({
            id: "landing-hit",
            data: lands,
            getPosition: (d) => d.p,
            getRadius: 22,
            radiusUnits: "pixels",
            pickable: true,
            autoHighlight: true,
            highlightColor: [255, 255, 255, 90],
            onClick: pick,
            getFillColor: [255, 255, 255, 1],
          }),
          new ScatterplotLayer({
            id: "landings",
            data: lands,
            getPosition: (d) => d.p,
            getRadius: 4 + pulse * 2,
            radiusUnits: "pixels",
            pickable: true,
            autoHighlight: true,
            highlightColor: [255, 255, 255, 90],
            onClick: pick,
            getFillColor: (d: { shot: Shot }) =>
              [...colourOf(spotTop[spotKey(d.shot)] ?? d.shot), 200] as [number, number, number, number],
            updateTriggers: { getRadius: [pulse], getFillColor: [spotTop] },
          }),
          // The top headlines carry their words on the map, so the news is what you see first.
          new TextLayer({
            id: "headline-labels",
            // One label at a time, for the headline being read now: several labels on the map at
            // once collided with each other and with the place names. None in the intro, whose titles say it.
            data: !withDesk && !focusedShot && featured?.kind === "headline" ? lands.filter((d) => d.shot.id === featured.id) : [],
            getPosition: (d) => d.p,
            getText: (d: { shot: Shot }) => {
              const t = d.shot.caption;
              return t.length > 46 ? `${t.slice(0, 44)}…` : t;
            },
            getSize: 13,
            getColor: dayTheme() ? [20, 20, 20, 255] : [255, 255, 255, 255],
            background: true,
            getBackgroundColor: dayTheme() ? [250, 245, 236, 225] : [20, 14, 8, 210],
            backgroundPadding: [6, 3],
            getPixelOffset: [0, -30],
            fontFamily: "Barlow, system-ui, sans-serif",
            characterSet: "auto",
            pickable: true,
            onClick: pick,
          }),
          new ScatterplotLayer({
            id: "flashes",
            data: flashes,
            getPosition: (d) => d.p,
            getRadius: (d) => d.r,
            radiusUnits: "meters",
            getFillColor: (d: { c: RGB; a: number }) =>
              [...d.c, d.a] as [number, number, number, number],
          }),
          new PathLayer({
            id: "trails",
            data: trails,
            getPath: (d) => d.path,
            getColor: (d) => d.color,
            getWidth: (d) => d.width,
            widthUnits: "pixels",
            capRounded: true,
            jointRounded: true,
          }),
          new ScatterplotLayer({
            id: "heads",
            data: heads,
            getPosition: (d) => d.p,
            getRadius: (d) => d.r ?? 4,
            radiusUnits: "pixels",
            // The wide dot is a soft halo round the bright core drawn on top of it.
            getFillColor: (d: { c: RGB; r?: number }) =>
              [...d.c, (d.r ?? 4) > 5 ? 120 : 255] as [
                number,
                number,
                number,
                number,
              ],
          }),
          new ScatterplotLayer({
            id: "rings",
            data: rings,
            getPosition: (d) => d.p,
            getRadius: (d) => d.r,
            radiusUnits: "meters",
            stroked: true,
            filled: false,
            getLineColor: (d: { c: RGB; a: number }) =>
              [...d.c, d.a] as [number, number, number, number],
            getLineWidth: (d) => d.w,
            lineWidthUnits: "pixels",
          }),
          new TextLayer({
            id: "names",
            // The pinned building's name is on the pin label already, and the three names fan out
            // up and down so they never sit on top of each other when the map is zoomed out.
            data: focusedShot ? city.buildings.filter((b) => b.id === focusedShot.target.id) : [],
            getPosition: (d) => [d.lng, d.lat, d.height + 40],
            getPixelOffset: (d) => [0, (city.buildings.indexOf(d) - 1) * 28],
            updateTriggers: { getPixelOffset: [city] },
            getText: (d) => d.name,
            getSize: 13,
            getColor: [238, 242, 248, 235],
            background: true,
            getBackgroundColor: [6, 10, 17, 200],
            backgroundPadding: [6, 3],
            fontFamily: "Inter, system-ui, sans-serif",
            characterSet: "auto",
            pickable: true,
            autoHighlight: true,
            highlightColor: [255, 255, 255, 90],
            onClick: pick,
          }),
          new ScatterplotLayer({
            id: "pin-halo",
            data: featured ? [featured] : [],
            getPosition: (d) => [d.pin.lng, d.pin.lat, 0],
            getRadius: 12 + pulse * 26,
            radiusUnits: "pixels",
            stroked: true,
            filled: false,
            getLineColor: [...pinC, Math.round(220 * (1 - pulse))] as [
              number,
              number,
              number,
              number,
            ],
            getLineWidth: 2.5,
            lineWidthUnits: "pixels",
            updateTriggers: { getRadius: [pulse], getLineColor: [pulse] },
          }),
          new ScatterplotLayer({
            id: "pin",
            data: featured ? [featured] : [],
            getPosition: (d) => [d.pin.lng, d.pin.lat, 0],
            getRadius: 11,
            radiusUnits: "pixels",
            stroked: true,
            filled: true,
            getFillColor: [...pinC, 255] as [number, number, number, number],
            getLineColor: [255, 255, 255, 255],
            getLineWidth: 3,
            lineWidthUnits: "pixels",
            pickable: true,
            onClick: openPin,
          }),
          new TextLayer({
            id: "pin-label",
            data: focusedShot ? [focusedShot] : [],
            getPosition: (d) => [d.pin.lng, d.pin.lat, 0],
            // A short label on the map; the full reason the pin sits here is in the bar's details.
            getText: (d) => (window.innerWidth < 640 ? pinShort(d.pin.label) : `${pinShort(d.pin.label)}  ·  tap for the briefing`),
            getSize: window.innerWidth < 640 ? 12 : 14,
            getPixelOffset: [0, -40],
            getColor: dayTheme() ? [20, 20, 20, 255] : [255, 255, 255, 255],
            background: true,
            getBackgroundColor: dayTheme() ? [250, 245, 236, 200] : [12, 9, 6, 170],
            backgroundPadding: [8, 5],
            fontFamily: "Inter, system-ui, sans-serif",
            fontWeight: 600,
            characterSet: "auto",
            pickable: true,
            onClick: openPin,
          }),
        ],
      });
    };
    let raf = 0;
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    if (alive) raf = requestAnimationFrame(loop);
    else draw();
    return () => {
      cancelAnimationFrame(raf);
      c.base = now();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shots, paths, city, hit, ready, alive, shot, roadsV, focus]);

  const url = shot?.source ? safeSourceUrl(shot.source.url) : null;
  const through = shot?.outcome === "through";
  // Tone by severity: only a critical finding gets the breaking treatment; the rest stay calm.
  const breaking = shot?.severity === "critical";
  // Choosing an alert plays its whole brief, each beat in its own voice: what happened, the read,
  // the case team's own words, what to do, and where the source is. Nothing plays until you choose.
  const chosenRun = useRef<number | undefined>(undefined);
  const [briefDone, setBriefDone] = useState(false);
  useEffect(() => {
    setBriefDone(false);
    if (!focus) return;
    const s = shots.find((x) => x.id === focus);
    if (!s) return;
    const idOfName = (name: string) =>
      desk?.roster.find((r) => r.name === name.replace(/ agent$/, ""))?.id ?? "anchor";
    const cues: { text: string; voice: string; agent?: string }[] = [
      { text: (s.severity === "critical" ? "Breaking. " : "") + s.anchor, voice: "anchor", agent: "Thandi" },
      { text: `${s.why} ${readOf(s)}`, voice: "sentinel", agent: "Kagiso" },
    ];
    const k = s.eventId ? (soc?.cases.find((c) => c.event_id === s.eventId) ?? null) : null;
    const chk = s.eventId ? (events.find((e) => e.id === s.eventId)?.checks ?? null) : null;
    // An open case plays exactly the story the SOC desk plays, line for line, so every line has its
    // recorded clip (Ike, 23 Dec: tapping an alert in the city view played nothing).
    const script = k && k.state !== "Closed" ? caseScripts((soc?.cases ?? []).filter((c) => c.state !== "Closed") as never).get(k.id) : undefined;
    if (script?.length) {
      cues.length = 0;
      for (const x of script) cues.push({ text: x.text, voice: idOfName(x.agent), agent: x.agent });
    } else if (k?.thread?.length) {
      // A case with a thread: the current brief leads, then the same lines the SOC desk shows.
      cues.length = 0;
      for (const [agent, text] of caseTeamLines(k, chk)) cues.push({ text, voice: idOfName(agent), agent });
    } else {
      if (k) for (const [agent, text] of caseTeamLines(k, chk)) cues.push({ text, voice: idOfName(agent), agent });
      cues.push({ text: `What to do: ${s.action}`, voice: "marshal", agent: "Johan" });
    }
    if (s.source) cues.push({ text: sourceLine(s.source.label), voice: "anchor", agent: "Thandi" });
    const mine = speakLines(cues, () => undefined, () => setBriefDone(true));
    chosenRun.current = mine;
    return () => stopSpeaking(mine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // Every agent on the case briefs in its own voice: what each one did, latest word first per agent.
  const hearTeam = () => {
    if (!kase) return;
    unlockSpeech();
    setListen(false);
    const idOf = (name: string) =>
      desk?.roster.find((r) => r.name === name.replace(/ agent$/, ""))?.id ??
      "anchor";
    const cues = caseTeamLines(kase, checked).map(([agent, text]) => ({
      text,
      voice: idOf(agent),
      agent,
    }));
    speakLines(
      cues,
      () => undefined,
      () => undefined,
    );
  };

  // Every hook sits above the early return below: a map that fails to start must not change the
  // number of hooks React sees, or the whole view crashes instead of showing the plain message.
  // Phones: the desk pill and the alerts sit just under the top bar, whose height changes as it wraps.
  const cityRef = useRef<HTMLElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const top = topRef.current, el = cityRef.current;
    if (!top || !el || typeof ResizeObserver === "undefined") return;
    const sync = () => el.style.setProperty("--city-top-h", `${Math.round(top.getBoundingClientRect().bottom - el.getBoundingClientRect().top)}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(top);
    return () => ro.disconnect();
  }, [failed]);
  if (failed) {
    return (
      <div className="city-failed">
        <p>
          The city map could not start on this device. The SOC desk still
          works.
        </p>
        <button className="btn btn-primary" onClick={onGlobe}>
          Back to the SOC desk
        </button>
      </div>
    );
  }

  const compactEl =
    shot && !brief && !withDesk ? (
      <div className={`city-bar ${through ? "through" : ""} ${breaking ? "breaking" : ""} ${barOpen ? "open" : ""}`}>
        <div className="city-bar-row">
          <button
            type="button"
            className="city-bar-text"
            aria-expanded={barOpen}
            aria-label={`${shot.caption}. ${barOpen ? "Hide" : "Show"} details`}
            onClick={() => setBarOpen((o) => !o)}
          >
            <span className={`sev-dot sev-${sevClass(shot)}`} aria-hidden />
            <span className="city-bar-cap" aria-live="polite">{shot.caption}</span>
            <BarIcon name={barOpen ? "down" : "up"} />
          </button>
          <div className="city-bar-icons">
            {!still && (
              <button
                type="button"
                className="icon-btn"
                aria-label={alertsPaused ? "Play the alerts" : "Pause the alerts"}
                title={alertsPaused ? "Play" : "Pause"}
                aria-pressed={alertsPaused}
                onClick={() => {
                  const pause = !alertsPaused;
                  manualPause.current = pause;
                  setAlertsPaused(pause);
                  setPlaying(!pause);
                }}
              >
                <BarIcon name={alertsPaused ? "play" : "pause"} />
              </button>
            )}
            <button
              type="button"
              className={`icon-btn ${listen ? "on" : ""}`}
              aria-label={listen ? "Stop Thandi" : "Listen to Thandi"}
              title={listen ? "Stop Thandi" : "Listen"}
              aria-pressed={listen}
              onClick={() => {
                if (!listen) unlockSpeech();
                setListen((v) => !v);
              }}
            >
              <BarIcon name={listen ? "mute" : "sound"} />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Next alert"
              title="Next"
              disabled={!shots.length}
              onClick={() => setFi((i) => (i + 1) % Math.max(1, shots.length))}
            >
              <BarIcon name="next" />
            </button>
          </div>
        </div>
        {barOpen && (
          <div className="city-bar-more">
            <p className="cfo-line"><b>For the business:</b> {businessLine({ kind: shot.kind === "flaw" ? "exploited" : shot.kind, title: shot.caption })}</p>
            {shot.pin?.label && <p className="city-where"><b>On the map:</b> {shot.pin.label}.</p>}
            {(published || pulled) && (
              <p className="city-times">
                {published && <span>Published {when(published)}</span>}
                {pulled && <span>Pulled into the SOC {when(pulled)}</span>}
              </p>
            )}
            {url && (
              <a className="city-source" href={url} target="_blank" rel="noopener noreferrer">
                Source: {shot.source?.label}
              </a>
            )}
            <div className="city-chips">
              <button className="chip-btn primary" onClick={() => setBrief(true)}>Briefing</button>
              {(focus || wide) && <button className="chip-btn" onClick={backToCity}>Back to the city</button>}
              <button className="chip-btn" aria-pressed={wide === "africa"} onClick={() => (wide === "africa" ? backToCity() : goWide("africa"))}>Africa</button>
              <button className="chip-btn" aria-pressed={wide === "world"} onClick={() => (wide === "world" ? backToCity() : goWide("world"))}>World</button>
              <button className="chip-btn" aria-pressed={sat} onClick={() => setSat((v) => !v)}>{sat ? "Street map" : "Satellite"}</button>
            </div>
            <div className="city-chips" role="tablist" aria-label="Who is looking">
              <span className="city-chips-label">Show for</span>
              {[{ id: "all", name: "Everyone" }, ...LENSES].map((l) => (
                <button
                  key={l.id}
                  role="tab"
                  aria-selected={l.id === lensId}
                  className={`chip-btn ${l.id === lensId ? "on" : ""}`}
                  onClick={() => { setLensId(l.id); setFi(0); setFocus(null); }}
                >
                  {l.name}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    ) : null;

  const headlineEl =
    shot && !brief && withDesk ? (
      <div
        className={`city-headline ${through ? "through" : ""} ${breaking ? "breaking" : ""} ${withDesk ? "with-desk" : ""}`}
      >
        {!withDesk && (
          <p className="city-hl-text" aria-live="polite">
            {breaking && <span className="chip-breaking">BREAKING</span>}
            <span
              className={`sev-dot sev-${sevClass(shot)}`}
              aria-hidden
            />
            {shot.caption}
          </p>
        )}
        {!withDesk && <p className="cfo-line"><b>For the business:</b> {businessLine({ kind: shot.kind === "flaw" ? "exploited" : shot.kind, title: shot.caption })}</p>}
        {focus && (published || pulled) && (
          <p className="city-times">
            {published && <span>Published {when(published)}</span>}
            {pulled && <span>Pulled into the SOC {when(pulled)}</span>}
          </p>
        )}
        {url && !withDesk && (
          <a
            className="city-source"
            href={url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Source: {shot.source?.label}
          </a>
        )}
        <div className="city-controls">
          {focus && url && (
            <button
              className={`btn btn-primary ${briefDone ? "pulse" : ""}`}
              onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
            >
              Open source
            </button>
          )}
          {(focus || wide) && (
            <button className="btn btn-ghost" onClick={backToCity}>
              Back to the city
            </button>
          )}
          <button className="btn btn-primary" onClick={() => setBrief(true)}>
            Briefing
          </button>
          {!still && (
            <button
              className="btn btn-ghost"
              onClick={() => {
                const pause = !alertsPaused;
                manualPause.current = pause;
                setAlertsPaused(pause);
                setPlaying(!pause);
              }}
              aria-pressed={alertsPaused}
            >
              {alertsPaused ? "Play" : "Pause"}
            </button>
          )}
          {!withDesk && (
            <button
              className="btn btn-ghost"
              aria-pressed={listen}
              onClick={() => {
                if (!listen) unlockSpeech();
                setListen((v) => !v);
              }}
            >
              {listen ? "Stop Thandi" : "Listen"}
            </button>
          )}
          {!withDesk && (
            <button
              className="btn btn-ghost"
              onClick={() =>
                setFi((i) => (i + 1) % Math.max(1, shots.length))
              }
              disabled={!shots.length}
            >
              Next
            </button>
          )}
          <button className="btn btn-ghost" aria-pressed={wide === "africa"} onClick={() => (wide === "africa" ? backToCity() : goWide("africa"))}>
            Africa
          </button>
          <button className="btn btn-ghost" aria-pressed={wide === "world"} onClick={() => (wide === "world" ? backToCity() : goWide("world"))}>
            World
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => setSat((v) => !v)}
            aria-pressed={sat}
          >
            {sat ? "Street map" : "Satellite"}
          </button>
        </div>
      </div>
    ) : null;

  return (
    <section ref={cityRef} className={`city ${withDesk ? "city-intro" : ""} ${deskOpen ? "desk-open" : ""} ${brief ? "brief-open" : ""}`} aria-label={`${city.name} city view`}>
      <div ref={box} className="city-map" />
      <div ref={topRef} className={`city-top ${withDesk ? 'with-desk' : ''}`}>
        {!withDesk && (
        <div className="city-title">
          <b>Threat City Africa</b>
          <small>
            Tonight&apos;s biggest security headlines and exploited flaws, on a
            real city map
          </small>
        </div>
        )}
        {!withDesk && (
          <div className="city-nav">
            <ViewSwitch view="city" onDesk={onGlobe} />
            <div className="city-picker" role="tablist" aria-label="Cities">
              {CITIES.map((c) => (
                <button
                  key={c.id}
                  role="tab"
                  aria-selected={c.id === cityId}
                  className={`city-pick ${c.id === cityId ? "on" : ""}`}
                  onClick={() => setCityId(c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>
        )}
        {withDesk && (
          <div className="city-tabs" role="tablist" aria-label="Cities">
            {CITIES.map((c) => (
              <button
                key={c.id}
                role="tab"
                aria-selected={c.id === cityId}
                className={`city-tab ${c.id === cityId ? "on" : ""}`}
                onClick={() => setCityId(c.id)}
              >
                {c.name}
              </button>
            ))}
          </div>
        )}
        <div className="city-score" aria-label="Tonight's score">
          <span className="score-stop">
            <b className="num">{score.stopped}</b> stopped
          </span>
          <span className="score-through">
            <b className="num">{score.through}</b> at risk
          </span>
        </div>
      </div>

      <div className={`city-side ${withDesk ? "with-desk" : ""}`}>
      {withDesk && headlineEl}
      <div
        className={`city-desk ${deskOpen ? "open" : ""} ${withDesk ? "with-desk" : ""}`}
      >
        <button
          className="city-desk-pill"
          onClick={() => setDeskOpen((v) => !v)}
          aria-expanded={deskOpen}
        >
          <span className="rail-live" aria-hidden />
          <span>
            <b>SOC desk</b>
            <small>
              {soc
                ? `${soc.agents.length} agents on shift, ${soc.counts.open ?? 0} open cases`
                : "Agents on shift"}
              {kase?.owner
                ? `. ${kase.owner.replace(/ agent$/, "")} owns this case`
                : ""}
            </small>
          </span>
          <span className="city-desk-toggle">{deskOpen ? "Hide" : "Open"}</span>
        </button>
        {deskOpen && soc && (
          <div className="city-desk-body">
            <AgentRail
              soc={soc}
              speaking={listen ? "Thandi" : null}
              owner={kase?.owner ?? null}
              onPick={(a) => setAgentFocus(a)}
            />
            <button
              className="btn btn-ghost"
              onClick={() => setCasesOpen(true)}
            >
              All cases
            </button>
          </div>
        )}
      </div>
      </div>

      {listen && askCity && (
        <div className="city-ask-next" role="group" aria-label="Read the next alert?">
          <span>Read the next alert?</span>
          <button type="button" className="btn btn-primary" onClick={() => { setAskCity(false); setFi((i) => (i + 1) % Math.max(1, shots.length)); }}>Yes, next alert</button>
          <button type="button" className="btn btn-ghost" onClick={() => { setAskCity(false); setListen(false); stopSpeaking(); }}>No thanks</button>
        </div>
      )}
      {(shots.length > 1 || lens) && !brief && (
        <div className={`city-alerts-drawer ${alertsOpen ? "open" : ""}`}>
          {alertsOpen && lens && (
            <p className="city-lens-note">
              {alertList(shots).length < 3 ? `Little ${lens.name.toLowerCase()} news in tonight's feeds. ` : ""}
              {lens.note}
            </p>
          )}
          {alertsOpen && (
            <ul id="city-alert-list" className="city-alerts" aria-label="Choose an alert" data-check="city-alerts">
              {alertList(shots).map((x) => (
                <li key={x.id}>
                  <button
                    className={`${focus === x.id ? "on" : ""}`}
                    onClick={() => flyIn(x)}
                    title={x.caption}
                  >
                    <span className={`sev-dot sev-${sevClass(x)}`} aria-hidden />
                    <small className="city-alert-tag">{x.kind === "headline" ? "News" : x.kind === "flaw" ? "Flaw" : "Noise"}</small>
                    {x.caption.length > 52 ? `${x.caption.slice(0, 50)}…` : x.caption}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            className="city-alerts-pill"
            onClick={() => setAlertsOpen((v) => !v)}
            aria-expanded={alertsOpen}
            aria-controls="city-alert-list"
          >
            <span className="rail-live" aria-hidden />
            {lens ? `${lens.name} alerts` : "Alerts"} <b className="num">{alertList(shots).length}</b>
            <span className="city-desk-toggle">{alertsOpen ? "Hide" : "Show"}</span>
          </button>
        </div>
      )}

      {casesOpen && soc && (
        <SocPanel
          soc={soc}
          focus={agentFocus}
          onFocus={setAgentFocus}
          onClose={() => setCasesOpen(false)}
          onOpen={(id) => {
            setCasesOpen(false);
            const k = shots.findIndex((x) => x.eventId === id);
            if (k >= 0) {
              setFocus(null);
              setFi(k);
              setBrief(true);
            }
          }}
        />
      )}

      {compactEl}
      {!shot && (
        <div className="city-headline">
          <p className="city-hl-text">
            {lens
              ? `Nothing in tonight's feeds ties to ${lens.name.toLowerCase()} yet. ${lens.note}`
              : "Nothing in tonight's feed for this city yet."}
          </p>
          {lens && (
            <div className="city-controls">
              <button className="btn btn-primary" onClick={() => setLensId("all")}>Show everything</button>
            </div>
          )}
        </div>
      )}

      {shot && brief && (
        <div
          className={`city-brief ${through ? "through" : ""} ${breaking ? "breaking" : ""}`}
          role="dialog"
          aria-label="Briefing"
        >
          <p className="cfo-line"><b>For the business:</b> {businessLine({ kind: shot.kind === "flaw" ? "exploited" : shot.kind, title: shot.caption })}</p>
          <p className="city-anchor">
            {breaking && <span className="chip-breaking">BREAKING</span>}
            {shot.anchor}
          </p>
          <p className="city-beat">
            <b>Analyst read:</b> {readOf(shot)}
          </p>
          <p className="city-beat">
            <b>What to do:</b> {shot.action}
          </p>
          <p className="city-why">{shot.why}</p>
          <dl className="soc-card" aria-label="Alert card">
            <div>
              <dt>Severity</dt>
              <dd>
                <span className={`sev-chip sev-${sevClass(shot)}`}>
                  {shot.kind === "headline"
                    ? "Headline, context only"
                    : shot.severity
                    ? shot.severity[0].toUpperCase() + shot.severity.slice(1)
                    : "Blocked at the edge"}
                </span>
              </dd>
            </div>
            <div>
              <dt>Technique</dt>
              <dd>{shot.technique}</dd>
            </div>
            <div>
              <dt>Confidence</dt>
              <dd>{shot.confidence}</dd>
            </div>
            <div>
              <dt>Recommended action</dt>
              <dd>{shot.action}</dd>
            </div>
            {kase && (
              <div>
                <dt>Case</dt>
                <dd>
                  {kase.id}, {kase.tier ? `${kase.tier} ` : ''}{(kase.queue_state ?? kase.state).toLowerCase()}{kase.sla ? `, ${kase.sla.clock.toLowerCase()} ${kase.sla.state}` : ''}
                  {kase.owner
                    ? `, ${kase.owner.replace(/ agent$/, "")} accountable`
                    : ""}
                </dd>
              </div>
            )}
            {evidence && (
              <div>
                <dt>Evidence</dt>
                <dd>{evidence}</dd>
              </div>
            )}
            {checked && (
              <div>
                <dt>Checked</dt>
                <dd>
                  {checked.by} passed {checked.passed} of {checked.total} checks
                  {checked.verdict === "capped"
                    ? ", single source so held at high"
                    : ""}
                </dd>
              </div>
            )}
            {url && (
              <div>
                <dt>Source</dt>
                <dd>
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    {shot.source?.label}
                  </a>
                </dd>
              </div>
            )}
          </dl>
          <div className="city-controls">
            <button className="btn btn-primary" onClick={() => setBrief(false)}>
              Back to headlines
            </button>
            {focus ? (
              <button className="btn btn-ghost" onClick={backToCity}>
                Back to the city
              </button>
            ) : (
              <button className="btn btn-ghost" onClick={() => flyIn(shot)}>
                Fly in
              </button>
            )}
            <button
              className="btn btn-ghost"
              aria-pressed={listen}
              onClick={() => {
                if (!listen) unlockSpeech();
                setListen((v) => !v);
              }}
            >
              {listen ? "Stop Thandi" : "Listen"}
            </button>
            {kase && (
              <button className="btn btn-ghost" onClick={() => hearTeam()}>
                Hear the case team
              </button>
            )}
            <button
              className="btn btn-ghost"
              onClick={() => setSat((v) => !v)}
              aria-pressed={sat}
            >
              {sat ? "Street map" : "Satellite"}
            </button>
          </div>
        </div>
      )}

      {ticker.length > 0 && !withDesk && (
        <div
          className={`city-ticker ${alive ? "" : "paused"} ${breakingNow.length ? "has-breaking" : ""}`}
          aria-label={breakingNow.length ? "Breaking news and headlines" : "Headlines"}
        >
          <span className="city-ticker-label">{breakingNow.length ? "Breaking news" : "Headlines"}</span>
          <div className="ticker-track">
            {[...ticker, ...ticker].map((t, i) => (
              <span
                key={`${t.id}-${i}`}
                className="ticker-item"
                aria-hidden={i >= ticker.length}
              >
                <span className={`sev-dot sev-${t.sev}`} />
                {t.hot && (
                  <span className="chip-breaking">BREAKING</span>
                )}
                {t.text}
                {t.url ? (
                  <a
                    href={t.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    tabIndex={i >= ticker.length ? -1 : 0}
                  >
                    {" "}
                    Source: {t.src}
                  </a>
                ) : (
                  <small> · {t.src}</small>
                )}
              </span>
            ))}
          </div>
        </div>
      )}

      <p className="city-note">
        The three marked towers stand for sectors, a large bank, a public hospital and a municipal
        office, not named organisations or real addresses. A real organisation is named only when a
        public report names it, linked. The attacks are real, from tonight&apos;s public feeds.{" "}
        <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer">
          IP Geolocation by DB-IP
        </a>
        .
      </p>
    </section>
  );
}
