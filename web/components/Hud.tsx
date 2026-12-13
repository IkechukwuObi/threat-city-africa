'use client';

import { hasEsri } from './DeepZoom';
import SearchBox from './SearchBox';
import { useEffect, useMemo, useState } from 'react';
import Broadcast from './Broadcast';
import ViewSwitch from './ViewSwitch';
import AnalysisBlock from './AnalysisBlock';
import SocPanel from './SocPanel';
import OpsPanel from './OpsPanel';
import { CHAPTERS, type Chapter } from '@/lib/chapters';
import { ago, compact, flag, pct } from '@/lib/format';
import { KIND_LABEL, SEVERITY_COLOR, SEVERITY_LABEL, categoryColor, categoryLabel, place, precisionNote, safeSourceUrl } from '@/lib/events';
import type { Desk, Events, History, Kev, Latest, Ops, Soc, SocCase, ThreatEvent } from '@/lib/types';
import { CaseOwner, CaseStepper } from './CaseProgress';

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  if (!now) return <span className="num">--:--:--</span>;
  const t = now.toLocaleTimeString('en-ZA', { timeZone: 'Africa/Johannesburg', hour12: false });
  return <span className="num">{t} SAST</span>;
}

function Sparkline({ values, color = 'var(--cyan)' }: { values: number[]; color?: string }) {
  const pts = values.slice(-72);
  if (pts.length < 2) {
    return <div className="spark-empty">History builds up one point every 15 minutes</div>;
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
    { id: 'bronze', label: 'Bronze', note: 'raw and immutable, as ingested', n: data.layers.bronze },
    { id: 'silver', label: 'Silver', note: 'normalised to OCSF and enriched', n: data.layers.silver },
    { id: 'gold', label: 'Gold', note: 'analytics ready, served to this console', n: data.layers.gold },
  ];
  const max = Math.max(...layers.map((l) => l.n), 1);
  return (
    <Panel title="Medallion data pipeline" className="panel-left">
      <div className="layers">
        {layers.map((l) => (
          <div key={l.id} className={`layer layer-${l.id}`}>
            <div className="layer-row">
              <b>{l.label}</b>
              <span className="num">{compact(l.n)} rows</span>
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
            <span className="num muted">{f.rows != null ? compact(f.rows) : 'lookup'}</span>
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
        <span>Observed behaviour</span>
        <span className="muted">MITRE ATT&amp;CK</span>
      </div>
      {data.categories.map((c) => (
        <div key={c.category} className="type">
          <span className="tname">{categoryLabel(c.category)}</span>
          <span className="tech num">{c.technique}</span>
          <span className="tbar">
            <span style={{ width: `${(100 * c.sources) / max}%` }} />
          </span>
          <span className="num">{compact(c.sources)}</span>
        </div>
      ))}
    </div>
  );
}

/** Ranked flow towards South Africa: where this cycle's hostile IPs sit, and what they mostly do. */
function InboundList({ data }: { data: Latest }) {
  const top = data.arcs.slice(0, 6);
  const max = Math.max(1, ...top.map((a) => a.sources));
  const kinds = [...new Set(top.map((a) => a.category).filter((c): c is string => !!c))];
  return (
    <section className="inbound" aria-label="Sources on public blocklists">
      <div className="inbound-head">
        <b>Sources on public blocklists</b>
        <small>Addresses on global blocklists, by country. Most are caught by sensors outside South Africa; this is not traffic seen at a South African network.</small>
      </div>
      <ol className="countries">
        {top.map((a) => (
          <li key={a.iso2} className={data.africa.some((c) => c.iso2 === a.iso2) ? 'is-africa' : ''}>
            <span className="flag">{flag(a.iso2)}</span>
            <span className="cname" title={a.category ? categoryLabel(a.category) : undefined}>
              {a.name}
            </span>
            <span className="cbar">
              <span style={{ width: `${(100 * a.sources) / max}%`, background: categoryColor(a.category) }} />
            </span>
            <span className="num">{compact(a.sources)}</span>
          </li>
        ))}
      </ol>
      {kinds.length > 0 && (
        <div className="inbound-key">
          {kinds.map((k) => (
            <span key={k}>
              <i style={{ background: categoryColor(k) }} />
              {categoryLabel(k)}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

function SourcesPanel({ data, history }: { data: Latest; history: History | null }) {
  return (
    <Panel title="Threat landscape, last 24 hours" className="panel-right">
      <div className="stats">
        <div>
          <b className="num">{compact(data.totals.sources)}</b>
          <small>malicious IPs</small>
        </div>
        <div>
          <b className="num">{compact(data.totals.attacks)}</b>
          <small>indicator hits</small>
        </div>
        <div>
          <b className="num">{data.totals.countries}</b>
          <small>countries</small>
        </div>
      </div>
      <div className="africa-callout">
        <div>
          <b className="num amber">{pct(data.totals.africa_sources, data.totals.sources)}</b>
          <small>originating in Africa</small>
        </div>
        <div>
          <b className="num amber">{data.totals.za_sources}</b>
          <small>originating in South Africa</small>
        </div>
      </div>
      <InboundList data={data} />
      <div className="spark-wrap">
        <small>Malicious IPs per 15 minute intelligence cycle</small>
        <Sparkline values={history?.series._total ?? []} />
      </div>
    </Panel>
  );
}

function KevList({ kev }: { kev: Kev | null }) {
  if (!kev) return null;
  return (
    <Panel title="CISA known exploited vulnerabilities" className="panel-kev">
      <p className="kev-sum num">
        {kev.added_30d} added in the last 30 days, {kev.count} in the catalogue, {kev.ransomware_known} linked to ransomware
      </p>
      <ol className="kev-list">
        {kev.latest.slice(0, 8).map((v) => (
          <li key={v.cve}>
            <a href={`https://nvd.nist.gov/vuln/detail/${v.cve}`} target="_blank" rel="noopener noreferrer">
              <b className="num">{v.cve}</b>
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
        <span className="num amber">Chapter {chapter.n}</span>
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
      {SEVERITY_LABEL[e.severity]}
    </span>
  );
}

function SourceLink({ e, label = 'View intel source' }: { e: ThreatEvent; label?: string }) {
  const url = safeSourceUrl(e.source_url);
  if (!url) return null;
  return (
    <a className="btn btn-ghost" href={url} target="_blank" rel="noopener noreferrer" title={e.source_name}>
      {label} <svg className="ext" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="M4.5 2.5h5v5M9.5 2.5 3 9" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
    </a>
  );
}

function EventCard({
  e,
  kase,
  onCase,
  rank,
  zoomed,
  onClose,
  onFly,
}: {
  e: ThreatEvent;
  kase: SocCase | null;
  onCase: () => void;
  rank: number;
  zoomed: boolean;
  onClose: () => void;
  onFly: () => void;
}) {
  const note = precisionNote(e);
  return (
    <aside className="event-card" style={{ ['--sev' as string]: SEVERITY_COLOR[e.severity] }} aria-label={e.title}>
      <div className="event-top">
        <SeverityTag e={e} />
        <span className="muted">{rank ? `Priority ${rank}, ` : ''}{rank ? KIND_LABEL[e.kind].toLowerCase() : KIND_LABEL[e.kind]}</span>
        <button className="x" onClick={onClose} aria-label="Close event">
          ×
        </button>
      </div>
      <h3>{e.title}</h3>
      <p>{e.detail}</p>
      <dl>
        <div>
          <dt>Origin</dt>
          <dd>{e.global ? 'Global: any exposed deployment' : place(e)}</dd>
        </div>
        <div>
          <dt>Location precision</dt>
          <dd title={note.detail}>{note.label}</dd>
        </div>
        <div>
          <dt>MITRE ATT&amp;CK</dt>
          <dd className="num">{e.technique || 'Not mapped'}</dd>
        </div>
        <div>
          <dt>Observed</dt>
          <dd>{ago(e.observed_at)}</dd>
        </div>
        <div>
          <dt>Intelligence source</dt>
          <dd>{e.source_name}</dd>
        </div>
      </dl>
      {kase && (
        <section className="event-case" aria-label="Case tracking">
          <CaseOwner c={kase} />
          <CaseStepper c={kase} />
          <button className="btn btn-ghost" onClick={onCase}>
            Track the case
          </button>
        </section>
      )}
      <AnalysisBlock a={e.analysis} />
      <div className="event-actions">
        {!e.global && !zoomed && (
          <button className="btn btn-primary" onClick={onFly}>
            Fly in to {e.precision === 'province' && e.region ? e.region : e.precision === 'city' && e.city ? e.city : e.country}
          </button>
        )}
        {e.global && (
          <button className="btn btn-ghost" onClick={onFly}>
            Show global view
          </button>
        )}
        <SourceLink e={e} />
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
          {SEVERITY_LABEL[s]} threat, select to fly in
        </span>
      ))}
      <span>
        <i className="legend-heat" /> Where listed addresses sit
      </span>
      <span>
        <i className="legend-arc" /> Sources on public blocklists, drawn to our Johannesburg vantage point, coloured by behaviour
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
  onZoom,
  zoomed,
  globe,
  soc,
  desk,
  ops,
  onCity,
  city = false,
  onGlobe,
}: {
  onCity?: () => void;
  /** Running over the city view: the same desk, tools and credits, without the globe's parts. */
  city?: boolean;
  onGlobe?: () => void;
  soc: Soc | null;
  desk: Desk | null;
  ops: Ops | null;
  data: Latest;
  kev: Kev | null;
  history: History | null;
  events: Events | null;
  headline: ThreatEvent[];
  selected: ThreatEvent | null;
  onSelect: (id: string | null) => void;
  onZoom: (id: string) => void;
  zoomed: boolean;
  globe: boolean;
}) {
  const [drawer, setDrawer] = useState(false);
  const [tour, setTour] = useState(false);
  const [rundown, setRundown] = useState(false);
  const [socOpen, setSocOpen] = useState(false);
  const [opsOpen, setOpsOpen] = useState(false);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [socFocus, setSocFocus] = useState<string | null>(null);
  const [voiceCredit, setVoiceCredit] = useState<string | null>(null);
  useEffect(() => {
    fetch('/audio/manifest.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((m: { engine?: string } | null) => setVoiceCredit(m?.engine ?? null))
      .catch(() => undefined);
  }, []);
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
    <div className={`hud ${city ? 'hud-city' : ''} ${(socOpen && soc) || (opsOpen && ops) ? 'has-panel' : ''} ${zoomed ? 'is-zoomed' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <div className="logo" aria-hidden>
            <span />
          </div>
          <div>
            <h1>
              Threat City Africa
            </h1>
            <p>A simulated security operations centre for South Africa, run by rule based agents and one open model on public threat feeds. Engineered in Johannesburg by Martin Obi</p>
            <p className="proves">
              <span>What this proves:</span>
              <button type="button" onClick={() => { setDrawer(true); setOpsOpen(false); setSocOpen(false); }}>a medallion pipeline</button>
              <button type="button" onClick={() => { setOpsOpen(true); setSocOpen(false); setDrawer(false); }}>quality gates and a scoreboard</button>
              <button type="button" onClick={() => { setSocOpen(true); setOpsOpen(false); setDrawer(false); }}>a skeptic and a verifier on every line</button>
              <a href="https://github.com/IkechukwuObi/threat-city-africa" target="_blank" rel="noopener noreferrer">open code</a>
            </p>
            <details className="map-limits">
              <summary>What this map shows and does not</summary>
              <p>
                It shows addresses on public blocklists and CISA&apos;s exploited flaws, refreshed every 15 minutes, and South African cyber news. It does not show traffic seen at any
                South African network, and the lines to Johannesburg mark our vantage point, not confirmed attacks on the city. South African addresses are shown no finer than a
                province. Corrections: open an issue on the GitHub repository.
              </p>
            </details>
          </div>
        </div>
        <div className="status">
          <span className={`mode ${data.data_mode === 'live' ? 'mode-live' : 'mode-sample'}`}>
            <span className="dot" />
            {data.data_mode === 'live' ? 'LIVE' : 'Offline sample'}
          </span>
          <span className="counter">
            <b className="num">{compact(data.totals.sources)}</b>
            <small>addresses on public blocklists today</small>
          </span>
          <span className="muted hide-sm">Updated {ago(data.generated_at)}</span>
          {Date.now() - new Date(data.generated_at).getTime() > 45 * 60_000 && (
            <span className="stale-flag" role="status">
              Data is more than 45 minutes old
            </span>
          )}
          <span className="hide-sm">
            <Clock />
          </span>
        </div>
      </header>

      <nav className="tools" aria-label="Views">
        {city ? <ViewSwitch view="city" onGlobe={onGlobe} /> : onCity && <ViewSwitch view="globe" onCity={onCity} />}
        {soc && (
          <button
            className={`tool ${socOpen ? 'on' : ''}`}
            aria-label={socOpen ? 'Close SOC agents' : undefined}
            onClick={() => {
              setSocOpen((o) => !o);
              setOpsOpen(false);
            }}
          >
            {socOpen ? 'Close' : `SOC agents, ${soc.counts.open ?? 0} open cases`}
          </button>
        )}
        {ops && (
          <button
            className={`tool ${opsOpen ? 'on' : ''}`}
            aria-label={opsOpen ? 'Close ops' : undefined}
            onClick={() => {
              setOpsOpen((o) => !o);
              setSocOpen(false);
              setDrawer(false);
            }}
          >
            {opsOpen ? 'Close' : 'Ops'}
          </button>
        )}
        <SearchBox events={events} soc={soc} data={data} onSelect={(id) => onSelect(id)} />
        <button className={`tool ${tour ? 'on' : ''}`} onClick={() => setTour((t) => !t)}>
          {tour ? 'Close capability tour' : 'Capability tour'}
        </button>
        <button
          className={`tool ${drawer ? 'on' : ''}`}
          onClick={() => {
            setDrawer((d) => !d);
            setOpsOpen(false);
          }}
        >
          {drawer ? 'Close architecture' : 'Architecture'}
        </button>
      </nav>

      {!globe && !city && (
        <div className="no-3d">3D rendering is unavailable in this browser. The intelligence feed continues without the globe.</div>
      )}

      {drawer && (
        <div className="drawer" role="dialog" aria-label="Architecture">
          <PipelinePanel data={data} />
          <SourcesPanel data={data} history={history} />
          <KevList kev={kev} />
        </div>
      )}

      {ops && opsOpen && !drawer && !socOpen && <OpsPanel ops={ops} onClose={() => setOpsOpen(false)} />}

      {soc && socOpen && !drawer && (
        <SocPanel
          soc={soc}
          focus={socFocus}
          onFocus={setSocFocus}
          onClose={() => setSocOpen(false)}
          onOpen={(id) => {
            setSocOpen(false);
            onSelect(id);
          }}
        />
      )}

      {selected && !city && !drawer && !zoomed && !socOpen && !opsOpen && (
        <EventCard
          kase={soc?.cases.find((c) => c.event_id === selected.id) ?? null}
          onCase={() => {
            setSocFocus(null);
            setSocOpen(true);
          }}
          e={selected}
          rank={rank}
          zoomed={zoomed}
          onClose={() => onSelect(null)}
          onFly={() => (selected.global ? onSelect(selected.id) : onZoom(selected.id))}
        />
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
                <span className="num">{c.n}</span> {c.title}
              </button>
            ))}
          </nav>
        </div>
      )}

      {!tour && events && (
        <Broadcast
          data={data}
          kev={kev}
          events={events.events}
          headline={headline}
          selected={selected}
          onSelect={onSelect}
          onZoom={onZoom}
          rundownOpen={rundown}
          setRundownOpen={setRundown}
          soc={soc}
          desk={desk}
          onAgent={(name) => {
            setSocFocus(name);
            setSocOpen(true);
          }}
        />
      )}

      {!city && !drawer && !zoomed && !socOpen && !opsOpen && !selected && <Legend />}

      <footer className={`credits ${creditsOpen ? 'is-open' : ''}`}>
        <span className="credits-short">
          <a href="https://db-ip.com" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a>
          <button type="button" className="credits-toggle" aria-expanded={creditsOpen} onClick={() => setCreditsOpen((v) => !v)}>
            {creditsOpen ? 'Hide sources' : 'Sources and credits'}
          </button>
        </span>
        <span className="credits-full">
        Data: <a href="https://www.blocklist.de" target="_blank" rel="noreferrer">blocklist.de</a>,{' '}
        <a href="https://rules.emergingthreats.net" target="_blank" rel="noreferrer">Emerging Threats</a>,{' '}
        <a href="https://iplists.firehol.org" target="_blank" rel="noreferrer">FireHOL</a>,{' '}
        <a href="https://isc.sans.edu" target="_blank" rel="noreferrer">SANS ISC DShield</a>,{' '}
        <a href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog" target="_blank" rel="noreferrer">
          CISA KEV
        </a>
        , <a href="https://nvd.nist.gov" target="_blank" rel="noreferrer">NIST NVD</a>,{' '}
        <a href="https://db-ip.com" target="_blank" rel="noreferrer">IP Geolocation by DB-IP</a>, NASA Black Marble,
        Natural Earth. Satellite:{' '}
        {hasEsri() ? (
          <>
            World Imagery, powered by{' '}
            <a href="https://www.esri.com" target="_blank" rel="noreferrer">Esri</a> (Esri, Maxar, Earthstar Geographics, and the
            GIS User Community), with{' '}
          </>
        ) : null}
        <a href="https://cloudless.eox.at" target="_blank" rel="noreferrer">EOxCloudless</a> by EOX IT Services GmbH (Contains
        modified Copernicus Sentinel data 2024). Street map:{' '}
        <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a>, OpenMapTiles,{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>.{' '}
        {voiceCredit === 'azure' ? (
          <>Narration voices: Azure AI Speech, South African English.</>
        ) : (
          <>
            Narration voices: <a href="https://huggingface.co/hexgrad/Kokoro-82M" target="_blank" rel="noreferrer">Kokoro 82M</a>{' '}
            (Apache 2.0).
          </>
        )} IP addresses are partially masked.
        {data.data_mode === 'sample' && ' Offline sample data: live intelligence replaces it every 15 minutes once deployed.'}
        </span>
      </footer>
    </div>
  );
}
