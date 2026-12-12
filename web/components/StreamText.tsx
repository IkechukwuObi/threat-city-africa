'use client';

import { useEffect, useState } from 'react';

/**
 * Reveals text a few characters at a time, the way the agent's line is being worked out on screen.
 * With reduced motion it shows the whole text at once.  The full text is always in a
 * hidden copy, so a screen reader hears it once, not letter by letter.
 */
export default function StreamText({ text, cps = 48, className }: { text: string; cps?: number; className?: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const still = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (still || !text) {
      setShown(text.length);
      return;
    }
    setShown(0);
    const step = Math.max(1, Math.round(cps / 30));
    const id = window.setInterval(() => {
      setShown((n) => {
        if (n + step >= text.length) {
          window.clearInterval(id);
          return text.length;
        }
        return n + step;
      });
    }, 1000 / 30);
    return () => window.clearInterval(id);
  }, [text, cps]);
  const done = shown >= text.length;
  return (
    <span className={className}>
      <span className="sr-only">{text}</span>
      <span aria-hidden>{text.slice(0, shown)}</span>
      {!done && <span className="stream-caret" aria-hidden />}
    </span>
  );
}
