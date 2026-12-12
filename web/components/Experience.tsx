'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { headlineEvents } from '@/lib/events';
import type { Events, History, Kev, Latest } from '@/lib/types';
import Hud from './Hud';
import SafeBoundary from './SafeBoundary';
import { hasWebGL } from '@/lib/webgl';

const GlobeScene = dynamic(() => import('./GlobeScene'), { ssr: false });

const BOOT = [
  'Ingesting threat intelligence feeds',
  'Landing raw telemetry in bronze',
  'Normalising to OCSF in silver',
  'Enriching indicators with geolocation',
  'Publishing the gold analytics layer',
];

function Boot({ ready }: { ready: boolean }) {
  const [step, setStep] = useState(0);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const id = setInterval(() => setStep((s) => Math.min(BOOT.length, s + 1)), 380);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (ready && step >= BOOT.length) {
      const t = setTimeout(() => setGone(true), 500);
      return () => clearTimeout(t);
    }
  }, [ready, step]);
  if (gone) return null;
  const leaving = ready && step >= BOOT.length;
  return (
    <div className={`boot ${leaving ? 'leaving' : ''}`}>
      <div className="boot-inner">
        <div className="boot-title">
          THREAT CITY <span>AFRICA</span>
        </div>
        <ul>
          {BOOT.map((b, i) => (
            <li key={b} className={i < step ? 'done' : i === step ? 'now' : ''}>
              <span className="mono">{i < step ? 'OK' : '..'}</span> {b}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function Experience() {
  const [data, setData] = useState<Latest | null>(null);
  const [kev, setKev] = useState<Kev | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gl, setGl] = useState<boolean | null>(null);
  const [events, setEvents] = useState<Events | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [flyKey, setFlyKey] = useState(0);

  useEffect(() => setGl(hasWebGL()), []);

  useEffect(() => {
    const get = (p: string) =>
      fetch(p, { cache: 'no-store' }).then((r) => {
        if (!r.ok) throw new Error(`${p} ${r.status}`);
        return r.json();
      });
    get('/data/latest.json').then(setData).catch((e) => setError(String(e)));
    get('/data/kev.json').then(setKev).catch(() => setKev(null));
    get('/data/history.json').then(setHistory).catch(() => setHistory(null));
    get('/data/events.json').then(setEvents).catch(() => setEvents(null));
  }, []);

  const selected = events?.events.find((e) => e.id === selectedId) ?? null;
  const focus = selected
    ? selected.global || selected.lat == null || selected.lng == null
      ? { lat: -14, lng: 24, alt: 2.7, key: `${selected.id}:${flyKey}` }
      : { lat: selected.lat, lng: selected.lng as number, alt: 0.95, key: `${selected.id}:${flyKey}` }
    : null;
  const select = (id: string | null) => {
    setSelectedId(id);
    setFlyKey((k) => k + 1);
  };

  if (error) {
    return <div className="fatal">The data could not load just now. {error}</div>;
  }

  return (
    <main className="stage">
      {data && gl && (
        <SafeBoundary label="The 3D globe" backdrop={<div className="globe-fallback" />}>
          <GlobeScene
            data={data}
            events={events?.events ?? []}
            headline={events?.headline ?? []}
            selectedId={selectedId}
            focus={focus}
            onSelect={select}
          />
        </SafeBoundary>
      )}
      {data && gl === false && <div className="globe-fallback" />}
      {data && (
        <SafeBoundary label="The live panels">
          <Hud
            data={data}
            kev={kev}
            history={history}
            events={events}
            headline={headlineEvents(events)}
            selected={selected}
            onSelect={select}
            globe={!!gl}
          />
        </SafeBoundary>
      )}
      <Boot ready={!!data} />
    </main>
  );
}
