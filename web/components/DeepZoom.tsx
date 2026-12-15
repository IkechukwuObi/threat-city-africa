"use client";

import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

// MapLibre 6 looks for its tile worker next to the bundle chunk, where Next.js never puts it, and then
// draws an empty map. The prebuild step copies the worker to public/maplibre.
if (typeof window !== "undefined")
  maplibregl.setWorkerUrl("/maplibre/maplibre-gl-worker.mjs");
import { useEffect, useRef, useState } from "react";
import {
  SEVERITY_COLOR,
  SEVERITY_LABEL,
  exposure,
  place,
  precisionNote,
  safeSourceUrl,
} from "@/lib/events";
import { ago } from "@/lib/format";
import { cardScript } from "@/lib/narration";
import { speakLines, stopSpeaking } from "@/lib/voice";
import type { ThreatEvent } from "@/lib/types";
import StreetView from "./StreetView";
import AnalysisBlock from "./AnalysisBlock";

/**
 * The drop from the globe into the city, on free OpenFreeMap vector tiles (OpenStreetMap data,
 * no key, no account), down to street level with 3D buildings. IP geolocation stops at a city,
 * so the marker is the city the IPs resolve to, never an address, and the brief says so.
 *
 * Under the roads and labels sits real satellite imagery: EOxCloudless (Sentinel-2, 10 metre
 * resolution, free for non-commercial use with attribution, no key). It shows the actual city.
 */

const SAT_YEAR = 2024;
const SAT_TILES = `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-${SAT_YEAR}_3857/default/g/{z}/{y}/{x}.jpg`;
const SAT_CREDIT = `<a href="https://cloudless.eox.at" target="_blank" rel="noopener">EOxCloudless</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data ${SAT_YEAR})`;

// Sharper imagery when the owner's Esri key is set at build time (NEXT_PUBLIC_ESRI_KEY, a key
// restricted to basemaps and this site's address). Without it, EOxCloudless stays the default.
const ESRI_KEY = process.env.NEXT_PUBLIC_ESRI_KEY ?? "";
export const ESRI_CREDIT =
  'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a>. World Imagery: Esri, Maxar, Earthstar Geographics, and the GIS User Community';
export const hasEsri = () => ESRI_KEY.length > 0;

/** Satellite imagery under every vector layer, so roads, labels and buildings sit on the real ground. */
export function addSatellite(m: maplibregl.Map) {
  if (m.getSource("tc-sat")) return;
  if (hasEsri()) {
    const tiles = `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(ESRI_KEY)}`;
    m.addSource("tc-sat", {
      type: "raster",
      tiles: [tiles],
      tileSize: 256,
      maxzoom: 19,
      attribution: ESRI_CREDIT,
    });
  } else {
    m.addSource("tc-sat", {
      type: "raster",
      tiles: [SAT_TILES],
      tileSize: 256,
      maxzoom: 15,
      attribution: SAT_CREDIT,
    });
  }
  // If Esri refuses the key (wrong referrer, expired, over the free limit), swap to EOxCloudless.
  if (hasEsri()) {
    let swapped = false;
    const onError = (ev: maplibregl.ErrorEvent & { sourceId?: string }) => {
      if (swapped || ev.sourceId !== "tc-sat") return;
      swapped = true;
      m.off("error", onError);
      const src = m.getSource("tc-sat") as
        | maplibregl.RasterTileSource
        | undefined;
      src?.setTiles([SAT_TILES]);
      m.setPaintProperty("tc-sat", "raster-saturation", 0.18);
      m.setPaintProperty("tc-sat", "raster-contrast", 0.14);
      // The credit follows the imagery actually shown.
      const ctrl = document.querySelector(".maplibregl-ctrl-attrib-inner");
      if (ctrl)
        ctrl.innerHTML = ctrl.innerHTML.replace(
          /Powered by[\s\S]*?Community/,
          SAT_CREDIT,
        );
    };
    m.on("error", onError);
  }
  const below = (m.getStyle().layers ?? []).find(
    (l) => l.type !== "background",
  )?.id;
  const tone = hasEsri()
    ? { "raster-contrast": 0.06 }
    : {
        "raster-contrast": 0.14,
        "raster-saturation": 0.18,
        "raster-brightness-min": 0.03,
      };
  m.addLayer(
    {
      id: "tc-sat",
      type: "raster",
      source: "tc-sat",
      paint: {
        "raster-opacity": 1,
        "raster-resampling": "linear",
        "raster-fade-duration": 200,
        ...tone,
      },
    },
    below,
  );
}

/** Satellite on: the imagery with place names only. Off: the night street map. */
export function showSatellite(m: maplibregl.Map, on: boolean) {
  for (const layer of m.getStyle().layers ?? []) {
    try {
      if (layer.id === "tc-sat")
        m.setLayoutProperty("tc-sat", "visibility", on ? "visible" : "none");
      else if (layer.id.startsWith("tc-")) continue;
      // Over the imagery the night map's ground, roads and grey blocks only muddy it, so they go;
      // place names stay.
      else if (
        (layer.type === "fill" && !layer.id.startsWith("area")) ||
        layer.type === "fill-extrusion" ||
        (layer.type === "line" &&
          /road|highway|street|path|rail|tunnel|bridge|transport|aeroway/.test(
            layer.id,
          ))
      )
        m.setLayoutProperty(layer.id, "visibility", on ? "none" : "visible");
    } catch {
      /* layer gone */
    }
  }
}

export const STYLE_DARK = "https://tiles.openfreemap.org/styles/dark";
export const STYLE_FALLBACK = "https://tiles.openfreemap.org/styles/positron";
const CITY_RADIUS_KM = 18;
const CITY_ZOOM = 14.8;

type Ring = {
  type: "Feature";
  properties: Record<string, never>;
  geometry: { type: "Polygon"; coordinates: [number, number][][] };
};

function circle(lng: number, lat: number, km: number, steps = 72): Ring {
  const coords: [number, number][] = [];
  const dLat = km / 110.574;
  const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    coords.push([lng + dLng * Math.cos(t), lat + dLat * Math.sin(t)]);
  }
  return {
    type: "Feature",
    properties: {},
    geometry: { type: "Polygon", coordinates: [coords] },
  };
}

/** One night palette for whichever style loads: deep navy ground, quiet roads, glowing water edges. */
export function nightPaint(m: maplibregl.Map) {
  for (const layer of m.getStyle().layers ?? []) {
    const id = layer.id;
    try {
      if (layer.type === "background")
        m.setPaintProperty(id, "background-color", "#060a11");
      if (layer.type === "fill") {
        const water = /water|ocean|lake|river/.test(id);
        const green = /park|wood|forest|grass|landcover/.test(id);
        m.setPaintProperty(
          id,
          "fill-color",
          water ? "#081a2c" : green ? "#0a1512" : "#0b1019",
        );
        if (/building/.test(id)) m.setPaintProperty(id, "fill-opacity", 0);
      }
      if (layer.type === "line") {
        const water = /water|river|stream/.test(id);
        const major = /motorway|trunk|primary/.test(id);
        const road = /road|street|highway|transport|bridge|tunnel|path/.test(
          id,
        );
        m.setPaintProperty(
          id,
          "line-color",
          water ? "#12385a" : major ? "#3a4b63" : road ? "#1c2636" : "#1a2230",
        );
      }
      if (layer.type === "symbol") {
        m.setPaintProperty(
          id,
          "text-color",
          /place|city|town|suburb/.test(id) ? "#d6e2f0" : "#7f90a8",
        );
        m.setPaintProperty(id, "text-halo-color", "#060a11");
        m.setPaintProperty(id, "text-halo-width", 1.2);
        if (/poi/.test(id)) m.setLayoutProperty(id, "visibility", "none");
      }
      if (layer.type === "fill-extrusion" && /building/.test(id))
        m.setLayoutProperty(id, "visibility", "none");
    } catch {
      /* a layer without that property */
    }
  }
}

/** The day palette: pale ground, white roads, soft blue water, dark labels. */
export function dayPaint(m: maplibregl.Map) {
  for (const layer of m.getStyle().layers ?? []) {
    const id = layer.id;
    try {
      if (layer.type === "background")
        m.setPaintProperty(id, "background-color", "#eef2f6");
      if (layer.type === "fill") {
        const water = /water|ocean|lake|river/.test(id);
        const green = /park|wood|forest|grass|landcover/.test(id);
        m.setPaintProperty(
          id,
          "fill-color",
          water ? "#b4d3ee" : green ? "#d3e6cd" : "#f4f5f7",
        );
        if (/building/.test(id)) m.setPaintProperty(id, "fill-opacity", 0);
      }
      if (layer.type === "line") {
        const water = /water|river|stream/.test(id);
        const major = /motorway|trunk|primary/.test(id);
        const road = /road|street|highway|transport|bridge|tunnel|path/.test(id);
        m.setPaintProperty(
          id,
          "line-color",
          water ? "#8bb7de" : major ? "#7f90a6" : road ? "#aab6c5" : "#c4cdd8",
        );
      }
      if (layer.type === "symbol") {
        m.setPaintProperty(
          id,
          "text-color",
          /place|city|town|suburb/.test(id) ? "#0b1626" : "#2d3b4e",
        );
        m.setPaintProperty(id, "text-halo-color", "#ffffff");
        m.setPaintProperty(id, "text-halo-width", 2);
        m.setPaintProperty(id, "text-halo-blur", 0);
        if (/poi/.test(id)) m.setLayoutProperty(id, "visibility", "none");
      }
      if (layer.type === "fill-extrusion" && /building/.test(id))
        m.setLayoutProperty(id, "visibility", "none");
    } catch {
      /* a layer without that property */
    }
  }
}

/** 3D buildings from the OpenMapTiles building layer, lit in the severity colour near the marker. */
export function addBuildings(m: maplibregl.Map, day = false) {
  const source = Object.keys(m.getStyle().sources ?? {}).find((s) =>
    /openmaptiles|vector/.test(s),
  );
  if (!source || m.getLayer("tc-buildings")) return;
  const firstLabel = (m.getStyle().layers ?? []).find(
    (l) => l.type === "symbol",
  )?.id;
  m.addLayer(
    {
      id: "tc-buildings",
      type: "fill-extrusion",
      source,
      "source-layer": "building",
      minzoom: 13,
      paint: {
        "fill-extrusion-color": [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "render_height"], 6],
          0,
          day ? "#d5dce5" : "#141c2a",
          40,
          day ? "#bcc7d5" : "#1d2a3e",
          120,
          day ? "#a3b2c6" : "#2a3c57",
        ],
        "fill-extrusion-height": [
          "interpolate",
          ["linear"],
          ["zoom"],
          13,
          0,
          14.5,
          ["coalesce", ["get", "render_height"], 6],
        ],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": 0.88,
        "fill-extrusion-vertical-gradient": true,
      },
    },
    firstLabel,
  );
}

export default function DeepZoom({
  event,
  onClose,
  at,
}: {
  event: ThreatEvent;
  onClose: () => void;
  /** When the data was published: the clips were rendered for that moment, so the words match. */
  at?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [sat, setSat] = useState(true);
  const satRef = useRef(true);
  const note = precisionNote(event);
  const color = SEVERITY_COLOR[event.severity];
  const city = event.precision === "city" && !!event.city;
  const url = safeSourceUrl(event.source_url);

  // Create the map once.
  useEffect(() => {
    if (!box.current) return;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: box.current,
        style: STYLE_DARK,
        center: [event.lng as number, event.lat as number],
        zoom: 2.6,
        maxPitch: 70,
        attributionControl: { compact: true },
        fadeDuration: 200,
      });
    } catch {
      setFailed(true);
      setArrived(true);
      return;
    }
    mapRef.current = m;
    let fellBack = false;
    m.on("error", () => {
      if (!fellBack && !m.isStyleLoaded()) {
        fellBack = true;
        m.setStyle(STYLE_FALLBACK);
      }
    });
    m.on("style.load", () => {
      nightPaint(m);
      addSatellite(m);
      addBuildings(m);
      showSatellite(m, satRef.current);
      if (!m.getSource("area")) {
        m.addSource("area", {
          type: "geojson",
          data: { type: "FeatureCollection", features: [] },
        });
        m.addLayer({
          id: "area-glow",
          type: "line",
          source: "area",
          paint: {
            "line-color": color,
            "line-width": 10,
            "line-blur": 8,
            "line-opacity": 0.35,
          },
        });
        m.addLayer({
          id: "area-fill",
          type: "fill",
          source: "area",
          paint: { "fill-color": color, "fill-opacity": 0.06 },
        });
        m.addLayer({
          id: "area-line",
          type: "line",
          source: "area",
          paint: {
            "line-color": color,
            "line-width": 1.4,
            "line-opacity": 0.85,
            "line-dasharray": [2, 2],
          },
        });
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
    });
    m.addControl(
      new maplibregl.NavigationControl({ visualizePitch: true }),
      "bottom-right",
    );
    return () => {
      markerRef.current?.remove();
      m.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    satRef.current = sat;
    const m = mapRef.current;
    if (m && ready) showSatellite(m, sat);
  }, [sat, ready]);

  // Fly to the event, and redraw the area and marker, whenever it changes.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || event.lat == null || event.lng == null) return;
    const lng = event.lng;
    const lat = event.lat;
    setArrived(false);
    const src = m.getSource("area") as maplibregl.GeoJSONSource | undefined;
    src?.setData({
      type: "FeatureCollection",
      features: city ? [circle(lng, lat, CITY_RADIUS_KM)] : [],
    });
    for (const id of ["area-fill", "area-line", "area-glow"])
      m.setPaintProperty(
        id,
        id === "area-fill" ? "fill-color" : "line-color",
        color,
      );

    markerRef.current?.remove();
    const el = document.createElement("div");
    el.className = `map-mk mk-${event.severity}`;
    el.innerHTML =
      '<span class="mk-ring"></span><span class="mk-ring mk-ring-late"></span><span class="mk-core"></span>';
    markerRef.current = new maplibregl.Marker({ element: el })
      .setLngLat([lng, lat])
      .addTo(m);

    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const done = () => setArrived(true);
    m.once("moveend", done);
    m.flyTo({
      center: [lng, lat],
      zoom: city ? CITY_ZOOM : 5,
      pitch: city ? 62 : 0,
      bearing: city ? -24 : 0,
      duration: reduce ? 0 : 5200,
      curve: 1.8,
      essential: true,
    });
    // A slow orbit once there, so the buildings read as 3D. Stops on any touch of the map.
    let orbit = 0;
    const spin = () => {
      if (reduce || !city) return;
      m.easeTo({
        bearing: m.getBearing() + 30,
        duration: 16000,
        easing: (t) => t,
      });
      orbit = window.setTimeout(spin, 16000);
    };
    const start = window.setTimeout(spin, reduce ? 0 : 5600);
    const stop = () => {
      clearTimeout(start);
      clearTimeout(orbit);
      m.stop();
    };
    m.once("mousedown", stop);
    m.once("touchstart", stop);
    m.once("wheel", stop);
    return () => {
      clearTimeout(start);
      clearTimeout(orbit);
      m.off("moveend", done);
    };
  }, [event, ready, city, color]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Only stop the brief this map started, never the briefing that flew us here.
  const briefRun = useRef<number | undefined>(undefined);
  useEffect(() => () => stopSpeaking(briefRun.current ?? -1), []);

  const playBrief = () => {
    if (speaking) {
      stopSpeaking(briefRun.current ?? -1);
      setSpeaking(false);
      return;
    }
    setSpeaking(true);
    briefRun.current = speakLines(
      cardScript(event, at ? new Date(at) : new Date()).map((text) => ({
        text,
        voice: "sentinel" as const,
      })),
      () => undefined,
      () => setSpeaking(false),
    );
  };

  const where = city
    ? `${event.city}${event.region ? `, ${event.region}` : ""}, ${event.country}`
    : event.country;

  return (
    <section className="zoom" aria-label={`Map of ${where}`}>
      <div ref={box} className="zoom-map" />
      <div className="zoom-veil" aria-hidden />
      <header className="zoom-head">
        <button className="btn btn-ghost" onClick={onClose}>
          Back to the globe
        </button>
        <button
          className="btn btn-ghost"
          aria-pressed={sat}
          onClick={() => setSat((v) => !v)}
        >
          {sat ? "Street map" : "Satellite"}
        </button>
      </header>
      <aside
        className={`brief ${arrived ? "is-in" : ""}`}
        style={{ ["--sev" as string]: color }}
        aria-label={`Location brief: ${where}`}
      >
        <small className="brief-kicker">
          {SEVERITY_LABEL[event.severity]} threat, location brief
        </small>
        <h3>{where}</h3>
        <p className="brief-what">{event.title}</p>
        <dl>
          <div>
            <dt>Who is exposed</dt>
            <dd>{exposure(event)}</dd>
          </div>
          <div>
            <dt>Where</dt>
            <dd>
              {place(event)}.{" "}
              <span className="muted">
                {note.label}: {note.detail}
              </span>
            </dd>
          </div>
          <div>
            <dt>Observed</dt>
            <dd>{ago(event.observed_at)}</dd>
          </div>
          <div>
            <dt>Source</dt>
            <dd>
              {url ? (
                <a href={url} target="_blank" rel="noopener noreferrer">
                  {event.source_name}
                </a>
              ) : (
                event.source_name
              )}
            </dd>
          </div>
        </dl>
        <AnalysisBlock a={event.analysis} />
        <div className="brief-actions">
          <button
            className="btn btn-primary"
            onClick={playBrief}
            aria-pressed={speaking}
          >
            {speaking ? "Stop the brief" : "Play the brief"}
          </button>
        </div>
        {city && (
          <StreetView lat={event.lat as number} lng={event.lng as number} />
        )}
      </aside>
      {failed && (
        <p className="zoom-failed">
          The street map needs WebGL, which this browser has turned off.
        </p>
      )}
    </section>
  );
}
