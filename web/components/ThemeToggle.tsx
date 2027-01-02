"use client";

import { useEffect, useState } from "react";
import { SUN, hhmm, sastClock, sunTheme } from "../lib/daylight";

type Theme = "day" | "night";
const PICK = "tc-theme-pick";

function readPick(): Theme | null {
  try {
    const p = sessionStorage.getItem(PICK);
    return p === "day" || p === "night" ? p : null;
  } catch {
    return null;
  }
}

/**
 * Day or night look. It switches on its own at sunrise and sunset in Johannesburg, checked every
 * minute. Pressing it picks the other look for this visit only; pressing again goes back to auto.
 */
export default function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>("night");
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    const apply = () => {
      const pick = readPick();
      const t = pick ?? sunTheme();
      if (document.documentElement.dataset.theme !== t) document.documentElement.dataset.theme = t;
      setTheme(t);
      setAuto(!pick);
    };
    apply();
    try { localStorage.removeItem("tc-theme"); } catch { /* an older version kept the pick for good */ }
    const id = setInterval(apply, 60000);
    // Every toggle on the page stays in step when one of them is pressed.
    window.addEventListener("tc-theme", apply);
    return () => { clearInterval(id); window.removeEventListener("tc-theme", apply); };
  }, []);
  const flip = () => {
    try {
      if (auto) sessionStorage.setItem(PICK, theme === "day" ? "night" : "day");
      else sessionStorage.removeItem(PICK);
    } catch { /* */ }
    window.dispatchEvent(new Event("tc-theme"));
  };
  const { month } = sastClock();
  const [rise, set] = SUN[month];
  return (
    <button
      type="button"
      className={`btn btn-ghost theme-toggle ${className}`}
      onClick={flip}
      aria-pressed={theme === "day"}
      aria-label={theme === "day" ? "Day look. Press for the night look" : "Night look. Press for the day look"}
      title={
        auto
          ? `Automatic: day from ${hhmm(rise)} to ${hhmm(set)} Johannesburg time. Press for ${theme === "day" ? "night" : "day"} on this visit`
          : "Your pick for this visit. Press to go back to automatic"
      }
    >
      {theme === "day" ? (
        <svg aria-hidden className="theme-sun" viewBox="0 0 24 24" width="22" height="22">
          <defs>
            <radialGradient id="tc-sun-core" cx="40%" cy="38%" r="65%">
              <stop offset="0" stopColor="#ffe08a" />
              <stop offset="0.55" stopColor="#f5a623" />
              <stop offset="1" stopColor="#d9730d" />
            </radialGradient>
          </defs>
          <g className="theme-sun-rays" stroke="#d9730d" strokeWidth="1.8" strokeLinecap="round">
            {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
              <line key={a} x1="12" y1="1.8" x2="12" y2="4.6" transform={`rotate(${a} 12 12)`} />
            ))}
          </g>
          <circle className="theme-sun-core" cx="12" cy="12" r="5.2" fill="url(#tc-sun-core)" />
        </svg>
      ) : (
        <span aria-hidden className="theme-ico night" />
      )}
    </button>
  );
}
