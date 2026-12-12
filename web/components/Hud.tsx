'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { CHAPTERS, type Chapter } from '@/lib/chapters';
import { ago, compact, flag, pct } from '@/lib/format';
import { KIND_LABEL, SEVERITY_COLOR, place, safeSourceUrl } from '@/lib/events';
import type { Events, History, Kev, Latest, ThreatEvent } from '@/lib/types';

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

function KevList({ kev }: { kev: Kev | null }) {
  if (!kev) return null;
  return (
    <Panel title="Exploited now: CISA KEV" className="panel-kev">
      <p className="kev-sum mono">
        {kev.added_30d} added in 30 days · {kev.count} total · {kev.ransomware_known} used in ransomware
      </p>
      <ol className="kev-list">
        {kev.latest.slice(0, 8).map((v) => (
          <li key={v.cve}>
            <a href={`https://nvd.nist.gov/vuln/detail/${v.cve}`} target="_blank" rel="noopener noreferrer">
              <b className="mono">{v.cve}</b>
            </a>{' '}
            {v.product.toLowerCase().startsWith(v.vendor.toLowerCase()) ? v.product : `${v.vendor} ${v.product}`}
            {v.ransomware && <em>ransomware</em>}
          </li>
        ))}
      </ol>
    </Panel>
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


function SeverityTag({ e }: { e: ThreatEvent }) {
  return (
    <span className={`sev sev-${e.severity}`} style={{ ['--sev' as string]: SEVERITY_COLOR[e.severity] }}>
      {e.severity}
    </span>
  );
}

function SourceLink({ e, label = 'Read source' }: { e: ThreatEvent; label?: string }) {
  const url = safeSourceUrl(e.source_url);
  if (!url) return null;
  return (
    <a className="src-link" href={url} target="_blank" rel="noopener noreferrer" title={e.source_name}>
      {label} <span aria-hidden>↗</span>
    </a>
  );
}

/** Top 5: opens as an alert, then settles into a strip that cycles one event at a time. */
function Headline({
  items,
  selected,
  onSelect,
}: {
  items: ThreatEvent[];
  selected: ThreatEvent | null;
  onSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const touched = useRef(false);

  useEffect(() => {
    const t = setTimeout(() => {
      if (!touched.current) setOpen(false);
    }, 9000);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (open || paused || selected || items.length < 2) return;
    const id = setInterval(() => setI((n) => (n + 1) % items.length), 7000);
    return () => clearInterval(id);
  }, [open, paused, selected, items.length]);

  if (!items.length) return null;
  const pick = (id: string) => {
    touched.current = true;
    setOpen(false);
    onSelect(id);
  };

  if (open) {
    return (
      <section className="alert" role="alertdialog" aria-label="Top 5 threats right now" onMouseEnter={() => (touched.current = true)}>
        <header className="alert-head">
          <span className="alert-live" />
          <b>TOP 5 RIGHT NOW</b>
          <span className="mono muted">from the latest feeds</span>
          <button className="x" onClick={() => setOpen(false)} aria-label="Close top 5">
            ×
          </button>
        </header>
        <ol className="alert-list">
          {items.map((e, n) => (
            <li key={e.id} style={{ animationDelay: `${0.15 + n * 0.12}s` }}>
              <button className="alert-row" onClick={() => pick(e.id)}>
                <span className="alert-n mono">{n + 1}</span>
                <span className="alert-text">
                  <b>{e.title}</b>
                  <small>
                    {KIND_LABEL[e.kind]} · {place(e)}
                  </small>
                </span>
                <SeverityTag e={e} />
              </button>
            </li>
          ))}
        </ol>
        <p className="alert-foot">Pick one to fly the globe to it.</p>
      </section>
    );
  }

  const cur = items[Math.min(i, items.length - 1)];
  return (
    <section
      className="strip"
      aria-label="Top 5 threats right now"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <button className="strip-label" onClick={() => setOpen(true)} title="Show all five">
        <span className="alert-live" /> TOP 5
      </button>
      <div className="strip-dots" role="tablist">
        {items.map((e, n) => (
          <button
            key={e.id}
            role="tab"
            aria-selected={n === i}
            className={`dot-n ${n === i ? 'on' : ''}`}
            onClick={() => setI(n)}
          >
            {n + 1}
          </button>
        ))}
      </div>
      <button key={cur.id} className="strip-item" onClick={() => onSelect(cur.id)}>
        <SeverityTag e={cur} />
        <b>{cur.title}</b>
        <span className="muted">{place(cur)}</span>
      </button>
      <button className="strip-go" onClick={() => onSelect(cur.id)}>
        {cur.global ? 'Show worldwide' : 'Locate'}
      </button>
      <SourceLink e={cur} label="Source" />
    </section>
  );
}

function EventCard({
  e,
  rank,
  onClose,
  onFly,
}: {
  e: ThreatEvent;
  rank: number;
  onClose: () => void;
  onFly: () => void;
}) {
  return (
    <aside className="event-card" style={{ ['--sev' as string]: SEVERITY_COLOR[e.severity] }} aria-label={e.title}>
      <div className="event-top">
        <SeverityTag e={e} />
        <span className="mono muted">{rank ? `#${rank} of top 5 · ` : ''}{KIND_LABEL[e.kind]}</span>
        <button className="x" onClick={onClose} aria-label="Close event">
          ×
        </button>
      </div>
      <h3>{e.title}</h3>
      <p>{e.detail}</p>
      <dl>
        <div>
          <dt>Where</dt>
          <dd>{e.global ? 'Global: wherever the product runs' : e.country}</dd>
        </div>
        <div>
          <dt>MITRE ATT&amp;CK</dt>
          <dd className="mono">{e.technique || 'n/a'}</dd>
        </div>
        <div>
          <dt>Seen</dt>
          <dd className="mono">{ago(e.observed_at)}</dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd>{e.source_name}</dd>
        </div>
      </dl>
      <div className="event-actions">
        <SourceLink e={e} />
        <button className="ghost" onClick={onFly}>
          {e.global ? 'Show worldwide' : 'Fly here again'}
        </button>
      </div>
    </aside>
  );
}

function Legend() {
  return (
    <div className="legend" aria-label="Legend">
      {(['critical', 'high', 'medium'] as const).map((s) => (
        <span key={s}>
          <i style={{ background: SEVERITY_COLOR[s], boxShadow: `0 0 8px ${SEVERITY_COLOR[s]}` }} />
          {s}
        </span>
      ))}
      <span>
        <i className="legend-arc" /> attack sources to the Johannesburg sensor
      </span>
    </div>
  );
}

export default function Hud({
  data,
  kev,
  history,
  events,
  headline,
  selected,
  onSelect,
  globe,
}: {
  data: Latest;
  kev: Kev | null;
  history: History | null;
  events: Events | null;
  headline: ThreatEvent[];
  selected: ThreatEvent | null;
  onSelect: (id: string | null) => void;
  globe: boolean;
}) {
  const [drawer, setDrawer] = useState(false);
  const [tour, setTour] = useState(false);
  const [active, setActive] = useState<string | null>('ingest');
  const chapter = useMemo(() => CHAPTERS.find((c) => c.id === active) ?? null, [active]);
  const rank = selected ? headline.findIndex((e) => e.id === selected.id) + 1 : 0;

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onSelect(null);
        setDrawer(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSelect]);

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
            {data.data_mode === 'live' ? 'LIVE' : 'OFFLINE SAMPLE'}
          </span>
          <span className="counter">
            <b className="mono">{compact(data.totals.sources)}</b>
            <small>attack sources today</small>
          </span>
          <span className="mono muted hide-sm">updated {ago(data.generated_at)}</span>
          <span className="hide-sm">
            <Clock />
          </span>
        </div>
      </header>

      <nav className="tools" aria-label="Views">
        <button className={`tool ${tour ? 'on' : ''}`} onClick={() => setTour((t) => !t)}>
          {tour ? 'Close the tour' : 'Take the tour'}
        </button>
        <button className={`tool ${drawer ? 'on' : ''}`} onClick={() => setDrawer((d) => !d)}>
          {drawer ? 'Close details' : 'How it works'}
        </button>
      </nav>

      {!globe && (
        <div className="no-3d">This browser cannot draw the 3D globe, so events show without the map.</div>
      )}

      {drawer && (
        <div className="drawer" role="dialog" aria-label="How it works">
          <PipelinePanel data={data} />
          <SourcesPanel data={data} history={history} />
          <KevList kev={kev} />
        </div>
      )}

      {selected && !drawer && (
        <EventCard e={selected} rank={rank} onClose={() => onSelect(null)} onFly={() => onSelect(selected.id)} />
      )}

      {tour && (
        <div className="tour">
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
        </div>
      )}

      {!tour && events && <Headline items={headline} selected={selected} onSelect={(id) => onSelect(id)} />}

      <Legend />

      <footer className="credits">
        Data: <a href="https://www.blocklist.de" target="_blank" rel="noreferrer">blocklist.de</a> ·{' '}
        <a href="https://rules.emergingthreats.net" target="_blank" rel="noreferrer">Emerging Threats</a> ·{' '}
        <a href="https://iplists.firehol.org" target="_blank" rel="noreferrer">FireHOL</a> ·{' '}
        <a href="https://isc.sans.edu" target="_blank" rel="noreferrer">SANS ISC DShield</a> ·{' '}
        <a href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog" target="_blank" rel="noreferrer">
          CISA KEV
        </a>{' '}
        · <a href="https://nvd.nist.gov" target="_blank" rel="noreferrer">NIST NVD</a> ·{' '}
        <a href="https://db-ip.com" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a> · NASA Black Marble ·
        Natural Earth · Addresses shown with the last part hidden.
        {data.data_mode === 'sample' && ' Offline sample data: the live feed replaces it every 30 minutes once deployed.'}
      </footer>
    </div>
  );
}
