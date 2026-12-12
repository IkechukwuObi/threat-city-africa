'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import * as maplibregl from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import type { PickingInfo } from '@deck.gl/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CITIES, CITY_ZOOM, type City, type Land, SAT_STREET_ZOOM, STREET_ZOOM, type Shot, SHIELD_M, footprint, shotPath, shotsFor } from '@/lib/city';
import { speakLines, stopSpeaking, unlockSpeech } from '@/lib/voice';
import { safeSourceUrl } from '@/lib/events';
import type { Arc, ThreatEvent } from '@/lib/types';
import { STYLE_DARK, STYLE_FALLBACK, addBuildings, addSatellite, nightPaint, showSatellite } from './DeepZoom';
import ViewSwitch from './ViewSwitch';

/**
 * The city screen. Real streets, terrain and buildings from open data; a made-up bank, hospital and
 * municipality in the middle; tonight's real attack traffic thrown at them. Each shot either stops
 * at the shield or gets through, with the reason in one plain sentence.
 */

const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const TERRAIN_CREDIT =
  '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain Tiles</a> by Mapzen, on AWS Open Data';
// The volley: a new line leaves every STAGGER ms, flies for FLY ms, then rings out for RING ms.
const STAGGER = 650;
const FLY = 2600;
const RING = 1500;
// The briefing moves to the next case this often (or when Izwi finishes speaking).
const CAPTION_MS = 8000;
const CITY_PITCH = 55;

const STOPPED: [number, number, number] = [79, 216, 255];
const THROUGH: [number, number, number] = [255, 59, 92];

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

type RGB = [number, number, number];
/** A phone screen gets a little more of the city at once. */
const cityZoom = () => CITY_ZOOM - (typeof window !== 'undefined' && window.innerWidth < 720 ? 0.6 : 0);
const colourOf = (s: Shot): RGB => (s.outcome === 'through' ? THROUGH : STOPPED);

/** Everything the overlay draws at one moment of the volley. */
function frame(shots: Shot[], paths: [number, number, number][][], t: number, still: boolean) {
  const trails: { path: [number, number, number][]; color: [number, number, number, number]; width: number }[] = [];
  const heads: { p: [number, number, number]; c: RGB }[] = [];
  const rings: { p: [number, number, number]; r: number; a: number; c: RGB; w: number }[] = [];
  const n = shots.length;
  const period = Math.max(n * STAGGER, FLY + RING + 400);
  shots.forEach((s, i) => {
    const path = paths[i];
    const c = colourOf(s);
    const end = path[path.length - 1];
    if (still) {
      trails.push({ path, color: [...c, 110], width: 2 });
      rings.push({ p: end, r: s.outcome === 'through' ? 260 : 150, a: 170, c, w: 2 });
      return;
    }
    const phase = (((t - i * STAGGER) % period) + period) % period;
    if (phase < FLY) {
      const f = phase / FLY;
      const head = Math.max(1, Math.round((path.length - 1) * f));
      const len = Math.round(path.length * 0.34);
      // A comet: three pieces of tail, fading out behind the head.
      for (const [from, to, alpha, w] of [
        [head - len, head - Math.round(len * 0.55), 50, 1.5],
        [head - Math.round(len * 0.55), head - Math.round(len * 0.2), 130, 2.5],
        [head - Math.round(len * 0.2), head, 245, 3.5 + s.weight * 1.5],
      ] as const) {
        const a = Math.max(0, from);
        if (to - a >= 1) trails.push({ path: path.slice(a, to + 1), color: [...c, alpha], width: w });
      }
      heads.push({ p: path[head], c });
    } else if (phase < FLY + RING) {
      const r = (phase - FLY) / RING;
      const big = s.outcome === 'through';
      rings.push({ p: end, r: 30 + r * (big ? 720 : 420) * (0.6 + s.weight * 0.4), a: 255 * (1 - r), c, w: big ? 4 : 2.5 });
      if (big && r > 0.25) rings.push({ p: end, r: 30 + (r - 0.25) * 900, a: 200 * (1 - r), c, w: 2 });
      if (r < 0.3) heads.push({ p: end, c: [255, 255, 255] });
    }
  });
  return { trails, heads, rings };
}

function towers(city: City, hit: Record<string, Shot['outcome']>) {
  return {
    type: 'FeatureCollection' as const,
    features: city.buildings.map((bld) => ({
      type: 'Feature' as const,
      properties: { id: bld.id, height: bld.height, through: hit[bld.id] === 'through' ? 1 : 0 },
      geometry: { type: 'Polygon' as const, coordinates: [footprint(bld, 90)] },
    })),
  };
}

export default function CityView({
  arcs,
  events,
  techniques,
  onGlobe,
}: {
  arcs: Arc[];
  events: ThreatEvent[];
  techniques?: Record<string, string>;
  onGlobe: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const [cityId, setCityId] = useState(CITIES[0].id);
  const city = CITIES.find((c) => c.id === cityId) ?? CITIES[0];
  const shots = useMemo(() => shotsFor(city, arcs, events, techniques), [city, arcs, events, techniques]);
  // South Africa's outline (with Lesotho inside it), so lines from abroad enter at the real border or coast.
  const [land, setLand] = useState<Land | null>(null);
  useEffect(() => {
    fetch('/geo/africa.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((fc: { features: { properties: { iso2: string }; geometry: { type: string; coordinates: unknown } }[] } | null) => {
        if (!fc) return;
        const out: Land = [];
        for (const f of fc.features) {
          if (f.properties.iso2 !== 'ZA' && f.properties.iso2 !== 'LS') continue;
          const g = f.geometry;
          if (g.type === 'Polygon') out.push(g.coordinates as Land[number]);
          else if (g.type === 'MultiPolygon') out.push(...(g.coordinates as Land));
        }
        if (out.length) setLand(out);
      })
      .catch(() => undefined);
  }, []);
  const paths = useMemo(() => shots.map((s) => shotPath(s, land)), [shots, land]);
  const [fi, setFi] = useState(0);
  const [focus, setFocus] = useState<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [listen, setListen] = useState(false);
  const [still, setStill] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sat, setSat] = useState(false);
  const satRef = useRef(false);
  satRef.current = sat;
  const focused = focus ? shots.find((s) => s.id === focus) : undefined;
  const shot: Shot | undefined = focused ?? shots[fi % Math.max(1, shots.length)];

  const score = useMemo(() => {
    const seen = new Set<string>();
    let stopped = 0;
    let through = 0;
    for (const s of shots) {
      const key = s.id.replace(/-\d+$/, '');
      if (seen.has(key)) continue;
      seen.add(key);
      if (s.outcome === 'through') through++;
      else stopped++;
    }
    return { stopped, through };
  }, [shots]);
  // The towers glow red when tonight's catalogue holds a flaw they run.
  const hit = useMemo(() => {
    const out: Record<string, Shot['outcome']> = {};
    for (const s of shots) if (s.outcome === 'through') out[s.target.id] = 'through';
    return out;
  }, [shots]);
  const ticker = useMemo(
    () =>
      events
        .filter((e) => e.severity === 'critical' || e.severity === 'high')
        .slice(0, 12)
        .map((e) => ({ id: e.id, sev: e.severity, text: e.title, src: e.source_name })),
    [events],
  );

  useEffect(() => setStill(reducedMotion()), []);

  // If the map has not drawn within 15 seconds, or the renderer throws outside React, say so plainly.
  useEffect(() => {
    if (ready || failed) return;
    const t = window.setTimeout(() => setFailed(true), 15000);
    return () => clearTimeout(t);
  }, [ready, failed]);
  useEffect(() => {
    const onErr = (e: ErrorEvent) => {
      const where = `${e.filename ?? ''} ${e.message ?? ''}`;
      if (/maplibre|deck|luma|webgl/i.test(where)) {
        console.error('[threat-city] city view renderer error', e.error ?? e.message);
        setFailed(true);
      }
    };
    window.addEventListener('error', onErr);
    return () => window.removeEventListener('error', onErr);
  }, []);

  // The map, once.
  useEffect(() => {
    if (!box.current) return;
    // deck.gl and the 3D buildings need WebGL2; older phones get the plain message instead of a black screen.
    if (!document.createElement('canvas').getContext('webgl2')) {
      setFailed(true);
      return;
    }
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
        container: box.current,
        style: STYLE_DARK,
        center: city.center,
        zoom: cityZoom(),
        pitch: CITY_PITCH,
        bearing: city.bearing,
        maxPitch: 78,
        maxZoom: 19,
        attributionControl: { compact: true, customAttribution: TERRAIN_CREDIT },
        fadeDuration: 200,
      });
    } catch {
      setFailed(true);
      return;
    }
    mapRef.current = m;
    let fellBack = false;
    m.on('error', () => {
      if (!fellBack && !m.isStyleLoaded()) {
        fellBack = true;
        m.setStyle(STYLE_FALLBACK);
      }
    });
    m.on('style.load', () => {
      nightPaint(m);
      addSatellite(m);
      showSatellite(m, false);
      addBuildings(m);
      try {
        if (!m.getSource('tc-dem')) {
          m.addSource('tc-dem', { type: 'raster-dem', tiles: [TERRAIN], encoding: 'terrarium', tileSize: 256, maxzoom: 14 });
          m.addLayer(
            {
              id: 'tc-hillshade',
              type: 'hillshade',
              source: 'tc-dem',
              paint: { 'hillshade-shadow-color': '#04070c', 'hillshade-highlight-color': '#2a3a52', 'hillshade-exaggeration': 0.45 },
            },
            (m.getStyle().layers ?? []).find((l: { type: string }) => l.type === 'line')?.id,
          );
        }
      } catch {
        /* terrain is a nice to have */
      }
      if (!m.getSource('tc-targets')) {
        m.addSource('tc-targets', { type: 'geojson', data: towers(city, {}) });
        m.addLayer({
          id: 'tc-targets',
          type: 'fill-extrusion',
          source: 'tc-targets',
          paint: {
            'fill-extrusion-color': ['case', ['==', ['get', 'through'], 1], '#7a2233', '#1f5b78'],
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-opacity': 0.95,
            'fill-extrusion-vertical-gradient': true,
          },
        });
      }
      try {
        m.setSky?.({ 'sky-color': '#060a11', 'horizon-color': '#0d1a2b', 'fog-color': '#060a11', 'horizon-fog-blend': 0.6, 'sky-horizon-blend': 0.5 });
      } catch {
        /* older renderer */
      }
      setReady(true);
    });
    try {
      // Drawn on its own canvas above the map: interleaved mode shares the map's WebGL context and is the riskier path.
      const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
      m.addControl(overlay);
      overlayRef.current = overlay;
    } catch (err) {
      console.error('[threat-city] attack lines could not start', err);
    }
    m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    return () => {
      overlayRef.current = null;
      m.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const backToCity = useCallback(() => {
    setFocus(null);
    mapRef.current?.flyTo({ center: city.center, zoom: cityZoom(), pitch: CITY_PITCH, bearing: city.bearing, duration: still ? 0 : 2200 });
  }, [city, still]);

  // A new city: fly there and refresh the towers.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    (m.getSource('tc-targets') as maplibregl.GeoJSONSource | undefined)?.setData(towers(city, hit));
    setFocus(null);
    m.flyTo({ center: city.center, zoom: cityZoom(), bearing: city.bearing, pitch: CITY_PITCH, duration: still ? 0 : 2400 });
    setFi(0);
  }, [city, hit, ready, still]);

  useEffect(() => {
    const m = mapRef.current;
    if (m && ready) showSatellite(m, sat);
  }, [sat, ready]);

  // One case, close up: fly down to street level where it landed.
  const flyIn = useCallback(
    (s: Shot) => {
      setFocus(s.id);
      const m = mapRef.current;
      if (!m) return;
      m.stop();
      m.flyTo({ center: [s.land.lng, s.land.lat], zoom: satRef.current ? SAT_STREET_ZOOM : STREET_ZOOM, pitch: 72, bearing: m.getBearing() + 25, duration: still ? 0 : 3200, essential: true });
    },
    [still],
  );
  const flyInRef = useRef(flyIn);
  flyInRef.current = flyIn;

  // The briefing walks through tonight's cases; with Izwi on, it waits for her to finish.
  useEffect(() => {
    if (!shots.length || !ready || !playing || focus || listen) return;
    const id = window.setTimeout(() => setFi((i) => (i + 1) % shots.length), CAPTION_MS);
    return () => clearTimeout(id);
  }, [fi, shots.length, ready, playing, focus, listen]);
  const run = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!listen || !shot) return;
    const mine = speakLines([{ text: shot.anchor, voice: 'anchor', agent: 'Izwi' }], () => undefined, () => {
      if (run.current !== mine) return;
      if (playing && !focus) window.setTimeout(() => setFi((i) => (i + 1) % Math.max(1, shots.length)), 1200);
    });
    run.current = mine;
    return () => stopSpeaking(mine);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listen, shot?.id]);
  useEffect(() => () => stopSpeaking(run.current ?? -1), []);

  // A slow drift of the camera while it plays, so the city never sits dead still.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || still || !playing || focus) return;
    const id = window.setInterval(() => {
      if (!m.isMoving()) m.easeTo({ bearing: m.getBearing() + 5, duration: 7800, easing: (x: number) => x });
    }, 8000);
    return () => clearInterval(id);
  }, [ready, still, playing, cityId, focus]);

  // The volley, drawn straight to the overlay each frame (no React render per frame).
  const clock = useRef({ base: 0, at: 0 });
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !ready) return;
    const c = clock.current;
    const now = () => (playing && !still ? c.base + (performance.now() - c.at) : c.base);
    c.at = performance.now();
    const pick = (info: PickingInfo) => {
      const o = info.object as { shot?: Shot; id?: string } | undefined;
      const s = o?.shot ?? shots.find((x) => x.target.id === o?.id && x.outcome === 'through') ?? shots.find((x) => x.target.id === o?.id);
      if (s) flyInRef.current(s);
      return true;
    };
    const featured = shot;
    const lands = shots.map((s) => ({ shot: s, p: [s.land.lng, s.land.lat, s.land.z] as [number, number, number] }));
    const draw = () => {
      const { trails, heads, rings } = frame(shots, paths, now(), still);
      overlay.setProps({
        layers: [
          new ScatterplotLayer({
            id: 'shields',
            data: city.buildings,
            getPosition: (d) => [d.lng, d.lat, 0],
            getRadius: SHIELD_M,
            radiusUnits: 'meters',
            radiusMinPixels: 12,
            stroked: true,
            filled: true,
            pickable: true,
            onClick: pick,
            getFillColor: (d) => (hit[d.id] ? [...THROUGH, 40] : [79, 216, 255, 22]),
            getLineColor: (d) => (hit[d.id] ? [...THROUGH, 200] : [79, 216, 255, 150]),
            getLineWidth: 2,
            lineWidthUnits: 'pixels',
            updateTriggers: { getFillColor: [hit], getLineColor: [hit] },
          }),
          new ScatterplotLayer({
            id: 'landings',
            data: lands,
            getPosition: (d) => d.p,
            getRadius: 4,
            radiusUnits: 'pixels',
            pickable: true,
            onClick: pick,
            getFillColor: (d: { shot: Shot }) => [...colourOf(d.shot), 170] as [number, number, number, number],
          }),
          new ScatterplotLayer({
            id: 'featured',
            data: featured ? [featured] : [],
            getPosition: (d) => [d.land.lng, d.land.lat, d.land.z],
            getRadius: 16,
            radiusUnits: 'pixels',
            stroked: true,
            filled: false,
            getLineColor: [255, 255, 255, 230],
            getLineWidth: 2,
            lineWidthUnits: 'pixels',
          }),
          new PathLayer({
            id: 'trails',
            data: trails,
            getPath: (d) => d.path,
            getColor: (d) => d.color,
            getWidth: (d) => d.width,
            widthUnits: 'pixels',
            capRounded: true,
            jointRounded: true,
          }),
          new ScatterplotLayer({
            id: 'heads',
            data: heads,
            getPosition: (d) => d.p,
            getRadius: 4,
            radiusUnits: 'pixels',
            getFillColor: (d: { c: RGB }) => [...d.c, 255] as [number, number, number, number],
          }),
          new ScatterplotLayer({
            id: 'rings',
            data: rings,
            getPosition: (d) => d.p,
            getRadius: (d) => d.r,
            radiusUnits: 'meters',
            stroked: true,
            filled: false,
            getLineColor: (d: { c: RGB; a: number }) => [...d.c, d.a] as [number, number, number, number],
            getLineWidth: (d) => d.w,
            lineWidthUnits: 'pixels',
          }),
          new TextLayer({
            id: 'names',
            data: city.buildings,
            getPosition: (d) => [d.lng, d.lat, d.height + 40],
            getText: (d) => d.name,
            getSize: 13,
            getColor: [238, 242, 248, 235],
            background: true,
            getBackgroundColor: [6, 10, 17, 200],
            backgroundPadding: [6, 3],
            fontFamily: 'Inter, system-ui, sans-serif',
            characterSet: 'auto',
            pickable: true,
            onClick: pick,
          }),
        ],
      });
    };
    let raf = 0;
    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };
    if (playing && !still) raf = requestAnimationFrame(loop);
    else draw();
    return () => {
      cancelAnimationFrame(raf);
      c.base = now();
    };
  }, [shots, paths, city, hit, ready, playing, still, shot]);

  const url = shot?.source ? safeSourceUrl(shot.source.url) : null;
  const through = shot?.outcome === 'through';

  if (failed) {
    return (
      <div className="city-failed">
        <p>The city map could not start on this device. The globe and the SOC desk still work.</p>
        <button className="btn btn-primary" onClick={onGlobe}>
          Back to the globe
        </button>
      </div>
    );
  }

  return (
    <section className="city" aria-label={`${city.name} city view`}>
      <div ref={box} className="city-map" />
      <div className="city-top">
        <div className="city-title">
          <b>Threat City Africa</b>
          <small>Tonight&apos;s real attack traffic against a made-up city</small>
        </div>
        <ViewSwitch view="city" onGlobe={onGlobe} />
        <div className="city-tabs" role="tablist" aria-label="Cities">
          {CITIES.map((c) => (
            <button key={c.id} role="tab" aria-selected={c.id === cityId} className={`city-tab ${c.id === cityId ? 'on' : ''}`} onClick={() => setCityId(c.id)}>
              {c.name}
            </button>
          ))}
        </div>
        <div className="city-score" aria-label="Tonight's score">
          <span className="score-stop">
            <b className="num">{score.stopped}</b> stopped
          </span>
          <span className="score-through">
            <b className="num">{score.through}</b> got through
          </span>
        </div>
      </div>

      <div className={`city-brief ${through ? 'through' : ''}`}>
        {shot ? (
          <>
            <p className="city-anchor" aria-live="polite">
              {through && <span className="chip-breaking">BREAKING</span>}
              {shot.anchor}
            </p>
            <dl className="soc-card" aria-label="Alert card">
              <div>
                <dt>Severity</dt>
                <dd>
                  <span className={`sev-chip sev-${shot.severity ?? 'blocked'}`}>
                    {shot.severity ? shot.severity[0].toUpperCase() + shot.severity.slice(1) : 'Blocked at the edge'}
                  </span>
                </dd>
              </div>
              <div>
                <dt>Technique</dt>
                <dd>{shot.technique}</dd>
              </div>
              <div>
                <dt>Confidence</dt>
                <dd>
                  {shot.confidence}
                  {url && (
                    <>
                      {' '}
                      <a href={url} target="_blank" rel="noopener noreferrer">
                        {shot.source?.label}
                      </a>
                    </>
                  )}
                </dd>
              </div>
              <div>
                <dt>Recommended action</dt>
                <dd>{shot.action}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p className="city-anchor">No attack traffic in tonight&apos;s feed for this city yet.</p>
        )}
        <div className="city-controls">
          {!still && (
            <button className="btn btn-ghost" onClick={() => setPlaying((p) => !p)} aria-pressed={!playing}>
              {playing ? 'Pause' : 'Play'}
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
            {listen ? 'Stop Izwi' : 'Listen'}
          </button>
          {focus ? (
            <button className="btn btn-ghost" onClick={backToCity}>
              Back to the city
            </button>
          ) : (
            <>
              <button className="btn btn-ghost" onClick={() => setFi((i) => (i + 1) % Math.max(1, shots.length))} disabled={!shots.length}>
                Next case
              </button>
              <button className="btn btn-ghost" onClick={() => shot && flyIn(shot)} disabled={!shot}>
                Fly in
              </button>
            </>
          )}
          <button className="btn btn-ghost" onClick={() => setSat((v) => !v)} aria-pressed={sat}>
            {sat ? 'Night map' : 'Satellite'}
          </button>
          <button className="btn btn-primary" onClick={onGlobe}>
            Open the SOC desk
          </button>
        </div>
      </div>

      {ticker.length > 0 && (
        <div className={`city-ticker ${playing && !still ? '' : 'paused'}`} aria-label="Latest headlines">
          <div className="ticker-track">
            {[...ticker, ...ticker].map((t, i) => (
              <span key={`${t.id}-${i}`} className="ticker-item" aria-hidden={i >= ticker.length}>
                <span className={`sev-dot sev-${t.sev}`} />
                {t.text}
                <small> · {t.src}</small>
              </span>
            ))}
          </div>
        </div>
      )}

      <p className="city-note">
        The bank, hospital and municipality are made up, and so is the software they run. The attacks are real, from tonight&apos;s
        public feeds.{' '}
        <a href="https://db-ip.com" target="_blank" rel="noopener noreferrer">
          IP Geolocation by DB-IP
        </a>
        .
      </p>
    </section>
  );
}
