'use client';

import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, useState } from 'react';
import { SEVERITY_COLOR, SEVERITY_LABEL, precisionNote } from '@/lib/events';
import type { ThreatEvent } from '@/lib/types';

/**
 * The drop from the globe into a street map, on free OpenFreeMap vector tiles (OpenStreetMap
 * data, no key, no account). It never zooms past what the data supports: a city when the IPs
 * resolve to one, the country otherwise. IP geolocation has no street address to show.
 */

const STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark';
const STYLE_FALLBACK = 'https://tiles.openfreemap.org/styles/positron';
const CITY_RADIUS_KM = 18;

type Ring = { type: 'Feature'; properties: Record<string, never>; geometry: { type: 'Polygon'; coordinates: [number, number][][] } };

function circle(lng: number, lat: number, km: number, steps = 72): Ring {
  const coords: [number, number][] = [];
  const dLat = km / 110.574;
  const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    coords.push([lng + dLng * Math.cos(t), lat + dLat * Math.sin(t)]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [coords] } };
}

/** Make the light fallback style read as a night map, in case the dark style is unavailable. */
function darken(m: maplibregl.Map) {
  for (const layer of m.getStyle().layers ?? []) {
    try {
      if (layer.type === 'background') m.setPaintProperty(layer.id, 'background-color', '#070b12');
      if (layer.type === 'fill') m.setPaintProperty(layer.id, 'fill-color', /water/.test(layer.id) ? '#0b1626' : '#0d121b');
      if (layer.type === 'line') m.setPaintProperty(layer.id, 'line-color', /water|river/.test(layer.id) ? '#14263d' : '#273244');
      if (layer.type === 'symbol') {
        m.setPaintProperty(layer.id, 'text-color', '#9fb0c6');
        m.setPaintProperty(layer.id, 'text-halo-color', '#070b12');
      }
    } catch {
      /* a layer without that property */
    }
  }
}

export default function DeepZoom({ event, onClose }: { event: ThreatEvent; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const note = precisionNote(event);
  const color = SEVERITY_COLOR[event.severity];
  const city = event.precision === 'city' && !!event.city;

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
        attributionControl: { compact: true },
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
      if (fellBack) darken(m);
      if (!m.getSource('area')) {
        m.addSource('area', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        m.addLayer({ id: 'area-fill', type: 'fill', source: 'area', paint: { 'fill-color': color, 'fill-opacity': 0.1 } });
        m.addLayer({
          id: 'area-line',
          type: 'line',
          source: 'area',
          paint: { 'line-color': color, 'line-width': 1.4, 'line-opacity': 0.8, 'line-dasharray': [2, 2] },
        });
      }
      setReady(true);
    });
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    return () => {
      markerRef.current?.remove();
      m.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Fly to the event, and redraw the area and marker, whenever it changes.
  useEffect(() => {
    const m = mapRef.current;
    if (!m || !ready || event.lat == null || event.lng == null) return;
    const lng = event.lng;
    const lat = event.lat;
    const src = m.getSource('area') as maplibregl.GeoJSONSource | undefined;
    src?.setData({ type: 'FeatureCollection', features: city ? [circle(lng, lat, CITY_RADIUS_KM)] : [] });
    m.setPaintProperty('area-fill', 'fill-color', color);
    m.setPaintProperty('area-line', 'line-color', color);

    markerRef.current?.remove();
    const el = document.createElement('div');
    el.className = `map-mk mk-${event.severity}`;
    el.innerHTML = '<span class="mk-ring"></span><span class="mk-ring mk-ring-late"></span><span class="mk-core"></span>';
    markerRef.current = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(m);

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    m.flyTo({
      center: [lng, lat],
      zoom: city ? 10.4 : 4.6,
      pitch: city ? 42 : 0,
      bearing: city ? -14 : 0,
      duration: reduce ? 0 : 3400,
      curve: 1.6,
      essential: true,
    });
  }, [event, ready, city, color]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const where = city ? `${event.city}${event.region ? `, ${event.region}` : ''}, ${event.country}` : event.country;

  return (
    <section className="zoom" aria-label={`Street map of ${where}`}>
      <div ref={box} className="zoom-map" />
      <div className="zoom-veil" aria-hidden />
      <header className="zoom-head" style={{ ['--sev' as string]: color }}>
        <div className="zoom-where">
          <small>
            {SEVERITY_LABEL[event.severity]} origin, {note.label.toLowerCase()}
          </small>
          <b>{where}</b>
        </div>
        <button className="btn btn-ghost" onClick={onClose}>
          Back to the globe
        </button>
      </header>
      <p className="zoom-note">
        <b>{note.label}.</b> {note.detail}
      </p>
      {failed && <p className="zoom-failed">The street map needs WebGL, which this browser has turned off.</p>}
    </section>
  );
}
