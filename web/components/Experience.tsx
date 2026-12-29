"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { headlineEvents } from "@/lib/events";
import { getLive } from "@/lib/live";
import Themba from "./Themba";
import AdminPanel from "./AdminPanel";
import IntroOverlay from "./IntroOverlay";
import { cityOfTheDay } from "@/lib/city";
import type {
  Sources,
  Desk,
  Events,
  History,
  Kev,
  Latest,
  Ops,
  Soc,
  Writeups,
} from "@/lib/types";
import Hud from "./Hud";
import SafeBoundary from "./SafeBoundary";
import SocDesk from "./SocDesk";
import { hasWebGL } from "@/lib/webgl";
import { loadClips } from "@/lib/voice";

const GlobeScene = dynamic(() => import("./GlobeScene"), { ssr: false });
const DeepZoom = dynamic(() => import("./DeepZoom"), { ssr: false });
const CityView = dynamic(() => import("./CityView"), {
  ssr: false,
  loading: () => (
    <div className="city-loading" role="status">
      Loading the city map
    </div>
  ),
});

// The steps the pipeline runs every 15 minutes, in its order, each done by a named agent.
const BOOT = [
  "Reading the latest cyber news",
  "Checking which attacks touch South Africa",
  "Finding where each attack comes from",
  "Matching reports about the same attack",
  "Putting the most serious stories first",
  "Checking every story twice",
  "Opening the newsroom",
];

function Boot({ ready }: { ready: boolean }) {
  const [step, setStep] = useState(0);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const id = setInterval(
      () => setStep((s) => Math.min(BOOT.length, s + 1)),
      380,
    );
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
    <div className={`boot ${leaving ? "leaving" : ""}`}>
      <div className="boot-inner">
        <div className="boot-title">Threat City Africa</div>
        <ul>
          {BOOT.map((b, i) => (
            <li key={b} className={i < step ? "done" : i === step ? "now" : ""}>
              <span className="boot-mark" aria-hidden /> {b}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}


/** Attach each open-model analyst note to the finding it was written for. */
function withNotes(ev: Events, notes: Writeups | null): Events {
  if (!notes?.items) return ev;
  return {
    ...ev,
    events: ev.events.map((e) => {
      const n = notes.items[e.id];
      return n && e.analysis
        ? {
            ...e,
            analysis: { ...e.analysis, note: n.text, noteModel: notes.model },
          }
        : e;
    }),
  };
}

export default function Experience() {
  const [data, setData] = useState<Latest | null>(null);
  const [kev, setKev] = useState<Kev | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gl, setGl] = useState<boolean | null>(null);
  const [events, setEvents] = useState<Events | null>(null);
  const [soc, setSoc] = useState<Soc | null>(null);
  const [sources, setSources] = useState<Sources | null>(null);
  const [desk, setDesk] = useState<Desk | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [news, setNews] = useState<any>(null);
  const [ops, setOps] = useState<Ops | null>(null);
  const stamp = useRef<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [flyKey, setFlyKey] = useState(0);
  const [zoomId, setZoomId] = useState<string | null>(null);
  const zoomTimer = useRef<number | null>(null);
  // The SOC desk is the main screen; the globe is one press away.
  const [view, setView] = useState<"soc" | "city" | "globe" | "admin">("soc");
  // Fetch the city map's code and its street style while the desk is idle, so City view opens at
  // once instead of loading from nothing when it is pressed (Ike, 28 Dec: the map was too slow).
  useEffect(() => {
    const warm = () => {
      import("./CityView").catch(() => undefined);
      fetch(`https://tiles.openfreemap.org/styles/${document.documentElement.dataset.theme === "day" ? "positron" : "dark"}`).catch(() => undefined);
    };
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number };
    const id = w.requestIdleCallback ? w.requestIdleCallback(warm, { timeout: 4000 }) : window.setTimeout(warm, 2500);
    return () => { if (!w.requestIdleCallback) window.clearTimeout(id); };
  }, []);
  // A sign in link that lands on the home page still opens the admin section, which reads the session.
  useEffect(() => {
    if (/(^|[#&])(access_token|error_code)=/.test(window.location.hash)) setView("admin");
  }, []);
  // A ten second city map intro, once per visit, skippable, never with reduced motion.
  const [intro, setIntro] = useState(false);

  // Load the voice manifest as the page opens, so the first briefing does not wait for it.
  useEffect(() => {
    loadClips();
  }, []);

  useEffect(() => {
    const ok = hasWebGL();
    setGl(ok);
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let seen = false;
    try {
      seen = sessionStorage.getItem("tc-intro") === "seen";
    } catch {
      /* private mode: play it */
    }
    // ?intro=1 plays it on demand, even after it has been seen.
    const q = new URLSearchParams(window.location.search).get("intro");
    const asked = q === "1";
    // ?intro=0 opens straight on the desk: Themba's screenshots use it.
    // Every first visit gets the intro titles (Ike, 23 Dec: "I still don't get an intro"). A device
    // with reduced motion or no 3D map gets the titles over the desk, without the flying city behind.
    void calm;
    if (q !== "0" && (asked || !seen)) setIntro(true);
  }, []);
  const endIntro = useCallback(() => {
    setIntro(false);
    try {
      sessionStorage.setItem("tc-intro", "seen");
    } catch {
      /* ignore */
    }
  }, []);
  useEffect(() => {
    if (!intro || !data) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && endIntro();
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
    };
  }, [intro, data, endIntro]);

  useEffect(() => {
    // Each refresh comes from the warehouse first, then the copy built into the site.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const get = (p: string) => getLive<any>(p);
    const loadAll = (first: boolean) => {
      get("/data/latest.json")
        .then((l: Latest) => {
          // Only reload the rest when the pipeline has published a new refresh.
          if (!first && l.generated_at === stamp.current) return;
          stamp.current = l.generated_at;
          setData(l);
          get("/data/kev.json")
            .then(setKev)
            .catch(() => setKev(null));
          get("/data/history.json")
            .then(setHistory)
            .catch(() => setHistory(null));
          // The old open model write-ups stopped with the laptop pipeline, so only live findings load.
          get("/data/events.json")
            .then((ev: Events) => setEvents(withNotes(ev, null)))
            .catch(() => setEvents(null));
          get("/data/soc.json")
            .then(setSoc)
            .catch(() => setSoc(null));
          get("/data/sources.json")
            .then(setSources)
            .catch(() => setSources(null));
          get("/data/desk.json")
            .then(setDesk)
            .catch(() => setDesk(null));
          // The news ticker reads the Supabase desk refresh, not the old pipeline's desk.json.
          get("/data/news.json")
            .then(setNews)
            .catch(() => setNews(null));
          get("/data/ops.json")
            .then(setOps)
            .catch(() => setOps(null));
        })
        .catch((e) => first && setError(String(e)));
    };
    loadAll(true);
    // The desk runs 24/7: look for a new refresh every few minutes while the page is open.
    const id = window.setInterval(
      () => document.visibilityState === "visible" && loadAll(false),
      180_000,
    );
    // A tab left in the background is paused by the browser, so it can show a refresh from hours
    // ago. Pull the newest the moment the page is looked at again, or the connection comes back.
    let lastPull = Date.now();
    const fresh = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastPull < 20_000) return;
      lastPull = Date.now();
      loadAll(false);
    };
    document.addEventListener("visibilitychange", fresh);
    window.addEventListener("focus", fresh);
    window.addEventListener("online", fresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", fresh);
      window.removeEventListener("focus", fresh);
      window.removeEventListener("online", fresh);
    };
  }, []);

  const headline = useMemo(() => headlineEvents(events), [events]);
  const techniques = useMemo(
    () =>
      Object.fromEntries(
        (data?.categories ?? []).map((c) => [c.category, c.technique]),
      ),
    [data],
  );
  const selected = events?.events.find((e) => e.id === selectedId) ?? null;
  const focus = selected
    ? selected.global || selected.lat == null || selected.lng == null
      ? { lat: -14, lng: 24, alt: 2.7, key: `${selected.id}:${flyKey}` }
      : {
          lat: selected.lat,
          lng: selected.lng as number,
          alt: 0.95,
          key: `${selected.id}:${flyKey}`,
        }
    : null;
  const select = useCallback((id: string | null) => {
    if (zoomTimer.current) clearTimeout(zoomTimer.current);
    setSelectedId(id);
    setFlyKey((k) => k + 1);
    setZoomId((z) => (z && z === id ? z : null));
  }, []);
  // A visitor's own pick flies the globe to the origin, then drops into the street map.
  const zoomTo = useCallback(
    (id: string) => {
      const e = events?.events.find((x) => x.id === id);
      select(id);
      if (!e || e.global || e.lat == null || e.lng == null) return;
      zoomTimer.current = window.setTimeout(() => setZoomId(id), gl ? 1600 : 0);
    },
    [events, gl, select],
  );
  const zoomed = events?.events.find((e) => e.id === zoomId) ?? null;

  if (error) {
    return (
      <div className="fatal">The data could not load just now. {error}</div>
    );
  }

  // Admin is a section of the same app, behind the owner's sign-in.
  if (view === "admin") {
    return (
      <SafeBoundary label="Admin">
        <AdminPanel onBack={() => setView("soc")} />
      </SafeBoundary>
    );
  }

  if (data && view === "soc") {
    return (
      <main className="stage stage-soc">
        <SafeBoundary label="The SOC desk">
          <SocDesk
            data={data}
            events={events?.events ?? []}
            headline={headline}
            soc={soc}
            desk={desk}
            sources={sources}
            news={news}
            onCity={gl ? () => setView("city") : undefined}
            onReplayIntro={() => setIntro(true)}
          />
        </SafeBoundary>
        {intro && (
          <div className={`intro ${gl ? "" : "intro-plain"}`} role="dialog" aria-label="City map intro">
            {gl && <SafeBoundary label="The city map intro">
              <CityView
                arcs={data.arcs}
                events={events?.events ?? []}
                techniques={techniques}
                onGlobe={endIntro}
                soc={soc}
                desk={desk}
                withDesk
              />
            </SafeBoundary>}
            <IntroOverlay data={data} soc={soc} events={events?.events ?? []} news={news} onDone={endIntro} cityName={cityOfTheDay().name} />
          </div>
        )}
        <Boot ready={!!data} />
        {!intro && <Themba view="soc" />}
      </main>
    );
  }

  // The City is the second view: the desk already carries the map.
  if (data && gl && view === "city") {
    return (
      <main className="stage">
        <SafeBoundary
          label="The city view"
          backdrop={<div className="globe-fallback" />}
        >
          <CityView
            arcs={data.arcs}
            events={events?.events ?? []}
            techniques={techniques}
            onGlobe={() => setView("soc")}
            soc={soc}
            desk={desk}
          />
        </SafeBoundary>
        <Themba view="city" onDesk={() => setView("soc")} />
      </main>
    );
  }

  return (
    <main className="stage">
      {data && gl && (
        <SafeBoundary
          label="The 3D globe"
          backdrop={<div className="globe-fallback" />}
        >
          <GlobeScene
            data={data}
            events={events?.events ?? []}
            headline={headline.map((e) => e.id)}
            selectedId={selectedId}
            focus={focus}
            onSelect={zoomTo}
          />
        </SafeBoundary>
      )}
      {data && gl === false && <div className="globe-fallback" />}
      {zoomed && (
        <SafeBoundary label="The street map">
          <DeepZoom
            event={zoomed}
            at={events?.generated_at}
            onClose={() => setZoomId(null)}
          />
        </SafeBoundary>
      )}
      {data && (
        <SafeBoundary label="The live panels">
          <Hud
            data={data}
            kev={kev}
            history={history}
            events={events}
            headline={headline}
            selected={selected}
            onSelect={select}
            onZoom={zoomTo}
            zoomed={!!zoomed}
            globe={!!gl}
            soc={soc}
            desk={desk}
            ops={ops}
            onCity={() => setView("soc")}
          />
        </SafeBoundary>
      )}
      <Boot ready={!!data} />
    </main>
  );
}
