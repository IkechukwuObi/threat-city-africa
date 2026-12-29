"use client";
// Loads a newer deploy without a manual refresh. It asks /version.json (never cached) every five
// minutes and whenever the tab comes back into view. When the live build differs from this page's,
// it reloads at a quiet moment: when the visitor returns to the tab, or once no voice is playing and
// no case is being read, so nobody is cut off mid sentence.
import { useEffect } from "react";
import { isCaseReading, isSpeaking } from "@/lib/voice";

const MINE = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";
const EVERY_MS = 5 * 60 * 1000;

function quiet(): boolean {
  if (isSpeaking() || isCaseReading()) return false;
  return Array.from(document.querySelectorAll("audio")).every((a) => a.paused);
}

export default function BuildWatch() {
  useEffect(() => {
    if (MINE === "dev") return;
    let stale = "";
    let busy = false;
    const reloadSoon = () => {
      if (document.visibilityState !== "visible") return; // reload on return instead
      if (!quiet()) return;
      // One reload per new build, so a cached page can never loop.
      try { if (sessionStorage.getItem("tc-build-reload") === stale) return; sessionStorage.setItem("tc-build-reload", stale); } catch { /* private mode */ }
      location.reload();
    };
    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        const r = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
        if (r.ok) {
          const live = String((await r.json())?.build ?? "");
          if (live && live !== MINE) stale = live;
        }
      } catch { /* offline: try again later */ }
      busy = false;
      if (stale) reloadSoon();
    };
    const onVis = () => { if (document.visibilityState === "visible") { if (stale) reloadSoon(); else check(); } };
    const t = setInterval(() => (stale ? reloadSoon() : check()), EVERY_MS);
    const q = setInterval(() => { if (stale) reloadSoon(); }, 20_000);
    document.addEventListener("visibilitychange", onVis);
    check();
    return () => { clearInterval(t); clearInterval(q); document.removeEventListener("visibilitychange", onVis); };
  }, []);
  return null;
}
