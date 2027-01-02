"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import ThemeToggle from "./ThemeToggle";
import { SHOW_INTRO_BUTTON } from "@/lib/flags";

/**
 * The settings menu, top right on every page: the small controls that do not need to sit on the
 * page itself (day or night, motion, the intro) and the links to every page, Admin included.
 * Admin opens the analyst's sign-in; its data stays locked to that sign-in.
 */
export default function SiteMenu() {
  const path = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const [onDesk, setOnDesk] = useState(false);
  const [onCity, setOnCity] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Install the site as an app (Ike, 22 Dec). Chrome and Edge offer a prompt; iPhones add it from Share.
  const [prompt, setPrompt] = useState<{ prompt: () => Promise<void> } | null>(null);
  const [installed, setInstalled] = useState(false);
  const [iosHelp, setIosHelp] = useState(false);
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/alerts-sw.js", { scope: "/" }).catch(() => {});
    setInstalled(window.matchMedia("(display-mode: standalone)").matches);
    const take = (e: Event) => { e.preventDefault(); setPrompt(e as unknown as { prompt: () => Promise<void> }); };
    const done = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener("beforeinstallprompt", take);
    window.addEventListener("appinstalled", done);
    return () => { window.removeEventListener("beforeinstallprompt", take); window.removeEventListener("appinstalled", done); };
  }, []);
  const ios = typeof navigator !== "undefined" && /iphone|ipad|ipod/i.test(navigator.userAgent);
  useEffect(() => {
    const look = () => {
      setOnCity(!!document.querySelector(".city:not(.city-intro)"));
      setOnDesk(!!document.querySelector(".socdesk"));
    };
    look();
    const id = window.setInterval(look, 1000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  if (path.startsWith("/admin")) return null;
  const links: [string, string][] = [
    ["/", "SOC desk"],
    ["/standup", "Standup"],
    ["/alerts", "Get alerts"],
    ["/explained", "Explained"],
    ["/voices", "Voices"],
    ["/admin", "Admin"],
  ];
  return (
    <div className={`site-menu ${open ? "open" : ""}`} ref={box}>
      <button type="button" className="site-menu-btn" aria-expanded={open} aria-label={open ? "Close the menu" : "Menu and settings"} onClick={() => setOpen((o) => !o)}>
        <svg aria-hidden viewBox="0 0 24 24" width="22" height="22"><path d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" /></svg>
      </button>
      {open && (
        <div className="site-menu-sheet" role="menu">
          <p className="site-menu-label">Settings</p>
          <div className="site-menu-row">
            <span>Day or night</span>
            <ThemeToggle />
          </div>
          {onCity && (
            <button type="button" className="site-menu-item" onClick={() => window.dispatchEvent(new Event("tc-toggle-motion"))}>
              Pause or play the map&apos;s motion
            </button>
          )}
          {SHOW_INTRO_BUTTON && onDesk && !onCity && (
            <button type="button" className="site-menu-item" onClick={() => { setOpen(false); window.dispatchEvent(new Event("tc-replay-intro")); }}>
              Watch the intro
            </button>
          )}
          {onDesk && !onCity && (
            <button type="button" className="site-menu-item" onClick={() => { setOpen(false); window.dispatchEvent(new Event("tc-tour")); }}>
              Guided tour
            </button>
          )}
          {!installed && (prompt || ios) && (
            <button type="button" className="site-menu-item" onClick={() => { if (prompt) { prompt.prompt().catch(() => {}); setPrompt(null); } else setIosHelp((v) => !v); }}>
              Install the app
            </button>
          )}
          {iosHelp && <p className="site-menu-hint">On iPhone, tap Share, then Add to Home Screen.</p>}
          <p className="site-menu-label">Pages</p>
          {links.map(([href, label]) => (
            <a key={href} className={`site-menu-item ${href === path ? "on" : ""}`} href={href} role="menuitem">
              {label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
