'use client';

import { useEffect, useMemo, useState } from 'react';
import { CHAPTERS, type Chapter } from '@/lib/chapters';
import { ago, compact, flag, pct } from '@/lib/format';
import type { History, Kev, Latest } from '@/lib/types';

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!now) return <span className="mono">--:--:--</span>;
  const t = now.toLocaleTimeString('en-ZA', { timeZone: 'Africa/Johannesburg', hour12: false });
  return <span className="mono">{t} SAST</span>;
}

function Sparkline({ values, color = 'var(--cyan)' }: { values: number[]; color?: string }) {
  const pts = values.slice(-72);
  if (pts.length < 2) {
    return <div className="spark-empty">History builds up one point every 30 minutes</div>;
  }
  const max = Math.max(...pts, 1);
  const min = Math.min(...pts);
  const w = 220;
  const h = 40;
  const d = pts
    .map((v, i) => {
      const x = (i / (pts.length - 1)) * w;
      const y = h - ((v - min) / Math.max(1, max - min)) * (h - 4) - 2;
      return `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden>
      <path d={`${d} L${w},${h} L0,${h} Z`} fill={color} opacity={0.12} />
      <path d={d} fill="none" stroke={color} strokeWidth={1.5} />
    </svg>
  );
}

function Panel({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-head">
        <span>{title}</span>
      </header>
      {children}
    </section>
  );
}

function PipelinePanel({ data }: { data: Latest }) {
  const layers = [
    { id: 'bronze', label: 'Bronze', note: 'raw, as fetched', n: data.layers.bronze },
    { id: 'silver', label: 'Silver', note: 'cleaned, OCSF shape', n: data.layers.silver },
    { id: 'gold', label: 'Gold', note: 'served to this view', n: data.layers.gold },
  ];
  const max = Math.max(...layers.map((l) => l.n), 1);
  return (
    <Panel title="Pipeline" className="panel-left">
      <div className="layers">
        {layers.map((l) => (
          <div key={l.id} className={`layer layer-${l.id}`}>
            <div className="layer-row">
              <b>{l.label}</b>
              <span className="mono">{compact(l.n)} rows</span>
            </div>
            <div className="bar">
              <span style={{ width: `${Math.max(4, (100 * l.n) / max)}%` }} />
            </div>
            <small>{l.note}</small>
          </div>
        ))}
      </div>
      <AttackTypes data={data} />
      <div className="feeds">
        {data.feeds.map((f) => (
          <div key={f.id} className="feed">
            <span className={`dot ${f.mode === 'sample' ? 'dot-amber' : 'dot-green'}`} />
            <span>{f.name}</span>
            <span className="mono muted">{f.rows != null ? compact(f.rows) : 'lookup'}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function AttackTypes({ data }: { data: Latest }) {
  const max = Math.max(1, ...data.categories.map((c) => c.sources));
  return (
    <div className="types">
      <div className="types-head">
        <span>What they were caught doing</span>
        <span className="muted">MITRE ATT&amp;CK</span>
      </div>
      {data.categories.map((c) => (
        <div key={c.category} className="type">
          <span className="tname">{c.category}</span>
          <span className="tech mono">{c.technique}</span>
          <span className="tbar">
            <span style={{ width: `${(100 * c.sources) / max}%` }} />
          </span>
          <span className="mono">{compact(c.sources)}</span>
        </div>
      ))}
    </div>
  );
}

function SourcesPanel({ data, history }: { data: Latest; history: History | null }) {
  const top = data.countries.slice(0, 7);
  const max = Math.max(...top.map((c) => c.sources), 1);
  return (
    <Panel title="Attack sources, last 24 h" className="panel-right">
      <div className="stats">
        <div>
          <b className="mono">{compact(data.totals.sources)}</b>
          <small>sources</small>
        </div>
        <div>
          <b className="mono">{compact(data.totals.attacks)}</b>
          <small>list hits</small>
        </div>
        <div>
          <b className="mono">{data.totals.countries}</b>
          <small>countries</small>
        </div>
      </div>
      <div className="africa-callout">
        <div>
          <b className="mono amber">{pct(data.totals.africa_sources, data.totals.sources)}</b>
          <small>from Africa</small>
        </div>
        <div>
          <b className="mono amber">{data.totals.za_sources}</b>
          <small>from South Africa</small>
        </div>
      </div>
      <ol className="countries">
        {top.map((c) => (
          <li key={c.iso2} className={c.continent === 'Africa' ? 'is-africa' : ''}>
            <span className="flag">{flag(c.iso2)}</span>
            <span className="cname">{c.name}</span>
            <span className="cbar">
              <span style={{ width: `${(100 * c.sources) / max}%` }} />
            </span>
            <span className="mono">{c.sources}</span>
          </li>
        ))}
      </ol>
      <div className="spark-wrap">
        <small>Sources seen, every 30 minutes</small>
        <Sparkline values={history?.series._total ?? []} />
      </div>
    </Panel>
  );
}

function KevTicker({ kev }: { kev: Kev | null }) {
  if (!kev) return null;
  const items = [...kev.latest, ...kev.latest];
  return (
    <div className="ticker" aria-label="Latest known exploited vulnerabilities from CISA">
      <div className="ticker-label">
        <b>CISA KEV</b>
        <span className="mono">
          {kev.added_30d} new in 30 days · {kev.count} total
        </span>
      </div>
      <div className="ticker-track">
        <div className="ticker-move">
          {items.map((v, i) => (
            <span key={`${v.cve}-${i}`} className="ticker-item">
              <b className="mono">{v.cve}</b> {v.vendor} {v.product}
              {v.ransomware && <em>ransomware</em>}
              <span className="mono muted">added {v.date_added}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function ChapterCard({ chapter, onClose }: { chapter: Chapter; onClose: () => void }) {
  return (
    <div className="chapter-card" role="dialog" aria-label={`Chapter ${chapter.n}: ${chapter.title}`}>
      <div className="chapter-top">
        <span className="mono amber">CHAPTER {chapter.n}</span>
        <span className="skill">{chapter.skill}</span>
        <button className="x" onClick={onClose} aria-label="Close chapter">
          ×
        </button>
      </div>
      <h2>{chapter.title}</h2>
      <p className="narration">{chapter.narration}</p>
      {chapter.points.length > 0 && (
        <ul>
          {chapter.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <p className="sig">Martin</p>
    </div>
  );
}

export default function Hud({ data, kev, history }: { data: Latest; kev: Kev | null; history: History | null }) {
  const [active, setActive] = useState<string | null>('ingest');
  const chapter = useMemo(() => CHAPTERS.find((c) => c.id === active) ?? null, [active]);
  return (
    <div className="hud">
      <header className="topbar">
        <div className="brand">
          <div className="logo" aria-hidden>
            <span />
          </div>
          <div>
            <h1>
              THREAT CITY <span>AFRICA</span>
            </h1>
            <p>An AI powered SIEM, built in Johannesburg by Martin Obi</p>
          </div>
        </div>
        <div className="status">
          <span className={`mode ${data.data_mode === 'live' ? 'mode-live' : 'mode-sample'}`}>
            <span className="dot" />
            {data.data_mode === 'live' ? 'LIVE FEEDS' : 'OFFLINE SAMPLE'}
          </span>
          <span className="mono muted">updated {ago(data.generated_at)}</span>
          <Clock />
        </div>
      </header>

      <PipelinePanel data={data} />
      <SourcesPanel data={data} history={history} />

      {chapter && <ChapterCard chapter={chapter} onClose={() => setActive(null)} />}

      <nav className="chapters" aria-label="Tour chapters">
        {CHAPTERS.map((c) => (
          <button
            key={c.id}
            className={`chip ${c.id === active ? 'on' : ''} ${c.ready ? '' : 'soon'}`}
            onClick={() => setActive(c.id === active ? null : c.id)}
            title={c.ready ? c.skill : `${c.skill}: being built`}
          >
            <span className="mono">{c.n}</span> {c.title}
          </button>
        ))}
      </nav>

      <KevTicker kev={kev} />

      <footer className="credits">
        Data: <a href="https://www.blocklist.de" target="_blank" rel="noreferrer">blocklist.de</a> ·{' '}
        <a href="https://rules.emergingthreats.net" target="_blank" rel="noreferrer">Emerging Threats</a> ·{' '}
        <a href="https://iplists.firehol.org" target="_blank" rel="noreferrer">FireHOL</a> ·{' '}
        <a href="https://isc.sans.edu" target="_blank" rel="noreferrer">SANS ISC DShield</a> ·{' '}
        <a href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog" target="_blank" rel="noreferrer">
          CISA KEV
        </a>{' '}
        · <a href="https://db-ip.com" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a> · NASA Black
        Marble · Natural Earth · Addresses shown with the last part hidden.
        {data.data_mode === 'sample' && ' Offline sample data: the live feed replaces it every 30 minutes once deployed.'}
      </footer>
    </div>
  );
}
