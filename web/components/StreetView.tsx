'use client';

import { useEffect, useState } from 'react';

/**
 * Street level photos near the city centre the IPs resolve to, from free and open sources only:
 * Panoramax (open data, no key) and, when a free Mapillary client token is configured,
 * Mapillary. Coverage is patchy, so nothing shows where neither has a photo nearby. The photo
 * shows the area, never the source of the attack: IP geolocation stops at a city.
 */

type Shot = { src: string; href: string; credit: string; licence: string; taken?: string };

const SPAN = 0.012; // about 1.3 km either side of the point
const MAPILLARY_TOKEN = process.env.NEXT_PUBLIC_MAPILLARY_TOKEN;

function bbox(lat: number, lng: number): [number, number, number, number] {
  return [lng - SPAN, lat - SPAN, lng + SPAN, lat + SPAN];
}

const httpsOnly = (u: unknown): string | null => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);

async function panoramax(lat: number, lng: number, signal: AbortSignal): Promise<Shot | null> {
  const r = await fetch(`https://api.panoramax.xyz/api/search?bbox=${bbox(lat, lng).join(',')}&limit=1`, { signal });
  if (!r.ok) return null;
  const j = (await r.json()) as {
    features?: { assets?: Record<string, { href?: string }>; properties?: Record<string, unknown>; providers?: { name?: string }[] }[];
  };
  const f = j.features?.[0];
  const src = httpsOnly(f?.assets?.sd?.href ?? f?.assets?.thumb?.href);
  const href = httpsOnly(f?.assets?.hd?.href) ?? src;
  if (!f || !src || !href) return null;
  const p = f.properties ?? {};
  const licence = typeof p.license === 'string' ? p.license : 'open licence';
  return {
    src,
    href,
    credit: `Panoramax${f.providers?.[0]?.name ? `, ${f.providers[0].name}` : ''}`,
    licence,
    taken: typeof p.datetime === 'string' ? p.datetime.slice(0, 10) : undefined,
  };
}

async function mapillary(lat: number, lng: number, signal: AbortSignal): Promise<Shot | null> {
  if (!MAPILLARY_TOKEN) return null;
  const u = `https://graph.mapillary.com/images?access_token=${encodeURIComponent(MAPILLARY_TOKEN)}&fields=id,thumb_1024_url,captured_at&bbox=${bbox(lat, lng).join(',')}&limit=1`;
  const r = await fetch(u, { signal });
  if (!r.ok) return null;
  const j = (await r.json()) as { data?: { id: string; thumb_1024_url?: string; captured_at?: number }[] };
  const d = j.data?.[0];
  const src = httpsOnly(d?.thumb_1024_url);
  if (!d || !src || !/^\d+$/.test(d.id)) return null;
  return {
    src,
    href: `https://www.mapillary.com/app/?pKey=${d.id}`,
    credit: 'Mapillary',
    licence: 'CC BY-SA 4.0',
    taken: d.captured_at ? new Date(d.captured_at).toISOString().slice(0, 10) : undefined,
  };
}

export default function StreetView({ lat, lng }: { lat: number; lng: number }) {
  const [shot, setShot] = useState<Shot | null>(null);
  const [state, setState] = useState<'loading' | 'none' | 'ok'>('loading');

  useEffect(() => {
    const ctl = new AbortController();
    setState('loading');
    setShot(null);
    (async () => {
      for (const source of [panoramax, mapillary]) {
        try {
          const s = await source(lat, lng, ctl.signal);
          if (s) {
            setShot(s);
            setState('ok');
            return;
          }
        } catch {
          if (ctl.signal.aborted) return;
        }
      }
      setState('none');
    })();
    return () => ctl.abort();
  }, [lat, lng]);

  if (state === 'loading') return <p className="street-note">Looking for an open street level photo nearby…</p>;
  if (state === 'none' || !shot) return <p className="street-note">No open street level photo near the city centre yet.</p>;
  return (
    <figure className="street">
      <a href={shot.href} target="_blank" rel="noopener noreferrer" aria-label="Open the street level photo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shot.src} alt="Street level photo near the city centre" loading="lazy" referrerPolicy="no-referrer" />
      </a>
      <figcaption>
        Near the city centre, not the attack source. {shot.credit}, {shot.licence}
        {shot.taken ? `, ${shot.taken}` : ''}.
      </figcaption>
    </figure>
  );
}
