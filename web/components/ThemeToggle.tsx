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
      <span aria-hidden className={`theme-ico ${theme}`} />
      {theme === "day" ? "Day" : "Night"}
    </button>
  );
}
