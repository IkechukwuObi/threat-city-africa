"use client";

import { useEffect, useState } from "react";

type Theme = "day" | "night";
function sastTheme(): Theme {
  const h = +new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", hour: "2-digit", hour12: false }).format(new Date());
  return h >= 6 && h < 18 ? "day" : "night";
}

/** Day or night look. It follows the clock in Johannesburg until the visitor picks one; the pick is remembered. */
export default function ThemeToggle({ className = "" }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>("night");
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    let pick: string | null = null;
    try { pick = localStorage.getItem("tc-theme"); } catch { /* */ }
    const t = pick === "day" || pick === "night" ? pick : sastTheme();
    setAuto(!(pick === "day" || pick === "night"));
    setTheme(t);
    document.documentElement.dataset.theme = t;
    // While following the clock, switch at 06:00 and 18:00 without a reload.
    const id = setInterval(() => {
      let p: string | null = null;
      try { p = localStorage.getItem("tc-theme"); } catch { /* */ }
      if (p === "day" || p === "night") return;
      const n = sastTheme();
      document.documentElement.dataset.theme = n;
      setTheme(n);
    }, 60000);
    return () => clearInterval(id);
  }, []);
  const flip = () => {
    const n: Theme = theme === "day" ? "night" : "day";
    try { localStorage.setItem("tc-theme", n); } catch { /* */ }
    document.documentElement.dataset.theme = n;
    setTheme(n);
    setAuto(false);
  };
  return (
    <button
      type="button"
      className={`btn btn-ghost theme-toggle ${className}`}
      onClick={flip}
      aria-pressed={theme === "day"}
      title={auto ? "Following the time in Johannesburg. Press to choose" : "Your choice, remembered on this device"}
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
      {theme === "day" ? "Day" : "Night"}
    </button>
  );
}
