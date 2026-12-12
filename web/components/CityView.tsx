'use client';

import 'maplibre-gl/dist/maplibre-gl.css';
import * as maplibregl from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CITIES, type City, type Shot, SHIELD_M, footprint, shotPath, shotsFor } from '@/lib/city';
import { safeSourceUrl } from '@/lib/events';
import type { Arc, ThreatEvent } from '@/lib/types';
import { STYLE_DARK, STYLE_FALLBACK, addBuildings, addSatellite, nightPaint, showSatellite } from './DeepZoom';

/**
 * The city screen. Real streets, terrain and buildings from open data; a made-up bank, hospital and
 * municipality in the middle; tonight's real attack traffic thrown at them. Each shot either stops
 * at the shield or gets through, with the reason in one plain sentence.
 */

const TERRAIN = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const TERRAIN_CREDIT =
  '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Terrain Tiles</a> by Mapzen, on AWS Open Data';
const FLY_MS = 2200;
const HOLD_MS = 3600;

const STOPPED: [number, number, number] = [79, 216, 255];
const THROUGH: [number, number, number] = [255, 59, 92];

function reducedMotion() {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function towers(city: City, hit: Record<string, Shot['outcome']>) {
  return {
    type: 'FeatureCollection' as const,
    features: city.buildings.map((bld) => ({
      type: 'Feature' as const,
      properties: { id: bld.id, height: bld.height, through: hit[bld.id] === 'through' ? 1 : 0 },
      geometry: { type: 'Polygon' as const, coordinates: [footprint(bld)] },
    })),
  };
}

export default function CityView({
  arcs,
  events,
  onGlobe,
}: {
  arcs: Arc[];
  events: ThreatEvent[];
  onGlobe: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const [cityId, setCityId] = useState(CITIES[0].id);
  const city = CITIES.find((c) => c.id === cityId) ?? CITIES[0];
  const shots = useMemo(() => shotsFor(city, arcs, events), [city, arcs, events]);
  const [idx, setIdx] = useState(0);
  const [progress, setProgress] = useState(1);
  const [playing, setPlaying] = useState(true);
  const [still, setStill] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sat, setSat] = useState(false);
  const shot: Shot | undefined = shots[idx % Math.max(1, shots.length)];

  const score = useMemo(
    () => ({
      stopped: shots.filter((s) => s.outcome === 'stopped').length,
      through: shots.filter((s) => s.outcome === 'through').length,
    }),
    [shots],
  );
  // The towers glow red when tonight's catalogue holds a flaw they run.
  const hit = useMemo(() => {
    const out: Record<string, Shot['outcome']> = {};
    for (const s of shots) if (s.outcome === 'through') out[s.target.id] = 'through';
    return out;
  }, [shots]);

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
        zoom: city.zoom,
        pitch: 62,
        bearing: city.bearing,
        maxPitch: 75,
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

  // A new city: fly there and refresh the towers.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready) return;
    (m.getSource('tc-targets') as maplibregl.GeoJSONSource | undefined)?.setData(towers(city, hit));
    m.flyTo({ center: city.center, zoom: city.zoom, bearing: city.bearing, pitch: 62, duration: still ? 0 : 2400 });
    setIdx(0);
  }, [city, hit, ready, still]);

  useEffect(() => {
    const m = mapRef.current;
    if (m && ready) showSatellite(m, sat);
  }, [sat, ready]);

  // The shot loop: fly the line in, hold the verdict, move to the next.
  useEffect(() => {
    if (!shots.length || !ready) return;
    if (still || !playing) {
      setProgress(1);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / FLY_MS);
      setProgress(p);
      if (t - start < FLY_MS + HOLD_MS) raf = requestAnimationFrame(tick);
      else setIdx((i) => (i + 1) % shots.length);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [idx, shots.length, playing, still, ready]);

  // A slow drift of the camera while it plays, so the city never sits dead still.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || still || !playing) return;
    const id = window.setInterval(() => {
      if (!m.isMoving()) m.easeTo({ bearing: m.getBearing() + 6, duration: 7800, easing: (x: number) => x });
    }, 8000);
    return () => clearInterval(id);
  }, [ready, still, playing, cityId]);

  // deck.gl: the shot in flight, the shields and the names.
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !ready) return;
    const path = shot ? shotPath(shot) : [];
    const upto = Math.max(2, Math.round(path.length * progress));
    const colour = shot?.outcome === 'through' ? THROUGH : STOPPED;
    const landed = progress >= 1;
    overlay.setProps({
      layers: [
        new ScatterplotLayer({
          id: 'shields',
          data: city.buildings,
          getPosition: (d) => [d.lng, d.lat, 0],
          getRadius: SHIELD_M,
          radiusUnits: 'meters',
          stroked: true,
          filled: true,
          getFillColor: (d) => (shot && landed && d.id === shot.target.id ? [...colour, 60] : [79, 216, 255, 18]),
          getLineColor: (d) =>
            shot && landed && d.id === shot.target.id ? [...colour, 230] : hit[d.id] ? [...THROUGH, 150] : [79, 216, 255, 120],
          getLineWidth: (d) => (shot && landed && d.id === shot.target.id ? 6 : 2),
          lineWidthUnits: 'pixels',
          updateTriggers: { getFillColor: [shot?.id, landed], getLineColor: [shot?.id, landed, hit], getLineWidth: [shot?.id, landed] },
        }),
        new PathLayer({
          id: 'shot',
          data: shot ? [{ path: path.slice(0, upto) }] : [],
          getPath: (d) => d.path,
          getColor: [...colour, 235],
          getWidth: 5,
          widthUnits: 'pixels',
          capRounded: true,
          jointRounded: true,
          updateTriggers: { getColor: [shot?.id] },
        }),
        new TextLayer({
          id: 'names',
          data: city.buildings,
          getPosition: (d) => [d.lng, d.lat, d.height + 30],
          getText: (d) => d.name,
          getSize: 13,
          getColor: [238, 242, 248, 235],
          background: true,
          getBackgroundColor: [6, 10, 17, 200],
          backgroundPadding: [6, 3],
          fontFamily: 'Inter, system-ui, sans-serif',
          characterSet: 'auto',
        }),
      ],
    });
  }, [shot, progress, city, hit, ready]);

  const url = shot?.source ? safeSourceUrl(shot.source.url) : null;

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
          <small>Tonight&apos;s real attack traffic against a made-up city block</small>
        </div>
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

      <div className={`city-caption ${shot?.outcome === 'through' ? 'through' : ''}`} aria-live="polite">
        {shot ? (
          <>
            <p className="city-what">{shot.caption}</p>
            <p className="city-why">{progress >= 1 ? shot.why : ' '}</p>
            {url && progress >= 1 && (
              <a className="cap-cite" href={url} target="_blank" rel="noopener noreferrer">
                Evidence: {shot.source?.label}
              </a>
            )}
          </>
        ) : (
          <p className="city-what">No attack traffic in tonight&apos;s feed for this city yet.</p>
        )}
        <div className="city-controls">
          {!still && (
            <button className="btn btn-ghost" onClick={() => setPlaying((p) => !p)} aria-pressed={!playing}>
              {playing ? 'Pause' : 'Play'}
            </button>
          )}
          <button className="btn btn-ghost" onClick={() => setIdx((i) => (i + 1) % Math.max(1, shots.length))} disabled={!shots.length}>
            Next attack
          </button>
          <button className="btn btn-ghost" onClick={() => setSat((s) => !s)} aria-pressed={sat}>
            {sat ? 'Night map' : 'Satellite'}
          </button>
          <button className="btn btn-primary" onClick={onGlobe}>
            Open the SOC desk
          </button>
        </div>
      </div>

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
