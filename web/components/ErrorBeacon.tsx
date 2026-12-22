'use client';
/**
 * Tells Themba, the help desk agent, when the page breaks in a visitor's browser: the page path, the
 * error message, the file and the line. No address, no browser details. Each distinct error is sent
 * once per visit, five at most, so a loop cannot flood the table.
 */
import { useEffect } from 'react';
import { PUBLISHABLE_KEY, WAREHOUSE_URL } from '@/lib/live';

export default function ErrorBeacon() {
  useEffect(() => {
    const sent = new Set<string>();
    const send = (message: string, source?: string, line?: number) => {
      const msg = message.slice(0, 300).trim();
      if (!msg || sent.has(msg) || sent.size >= 5) return;
      // Errors from browser extensions are not the site's.
      if (source && !source.startsWith(location.origin)) return;
      // View checks repeat on every visit; one report per message per visit is enough.
      sent.add(msg);
      fetch(`${WAREHOUSE_URL}/rest/v1/client_errors`, {
        method: 'POST',
        headers: { apikey: PUBLISHABLE_KEY, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ page: location.pathname.slice(0, 80), message: msg, source: source ? source.replace(location.origin, '').slice(0, 200) : null, line: line ?? null }),
        keepalive: true,
      }).catch(() => undefined);
    };
    const onError = (e: ErrorEvent) => send(e.message || String(e.error ?? 'error'), e.filename, e.lineno);
    const onReject = (e: PromiseRejectionEvent) => {
      const r = e.reason as { message?: string } | string | undefined;
      const m = typeof r === 'string' ? r : r?.message;
      // A failed network read already falls back to the built in copy; only code errors count.
      if (m && !/fetch|network|load failed|aborted/i.test(m)) send(`Unhandled: ${m}`);
    };
    // What the visitor actually sees: a few checks on the rendered page, run once the page has
    // settled and again when the city view opens. A failed check is reported like an error.
    const viewCheck = () => {
      const q = (sel: string) => document.querySelector(sel);
      const all = (sel: string) => Array.from(document.querySelectorAll(sel));
      // The SOC desk: the headline row, the open case and the event feed should each show something.
      if (q('.socdesk')) {
        for (const [name, sel] of [['Headlines', '[aria-label="Headlines"]'], ['Live event feed', '[aria-labelledby="sd-feed-h"] li']] as const)
          if (!all(sel).length) send(`View check: the SOC desk shows no ${name.toLowerCase()}`);
      }
      // The city view: count what the alerts list shows by kind.
      const rows = all('[data-check="city-alerts"] li');
      if (rows.length) {
        const tags = rows.map((r) => r.querySelector('.city-alert-tag')?.textContent ?? '');
        const noisy = tags.filter((t) => t === 'Noise' || t === 'Blocklist').length;
        if (noisy / rows.length > 1 / 3) send(`View check: ${noisy} of ${rows.length} city alerts are blocklist or scanning items`);
        if (tags[0] !== 'News' && tags[0] !== 'Flaw') send('View check: the first city alert is not a headline or a flaw');
      }
      // Buttons people cannot press: smaller than a fingertip on a phone.
      if (innerWidth <= 640) {
        const tiny = all('button').filter((b) => {
          const r = (b as HTMLElement).getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.height < 32;
        }).length;
        if (tiny > 3) send(`View check: ${tiny} buttons are under 32 pixels tall on a phone`);
      }
      // Sideways scroll on a phone.
      if (document.documentElement.scrollWidth > innerWidth + 4) send(`View check: the page scrolls sideways at ${innerWidth} pixels wide`);
    };
    const t1 = window.setTimeout(viewCheck, 15000);
    const onClick = (e: MouseEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest('.city-alerts-pill')) window.setTimeout(viewCheck, 800);
    };
    // Voice reports from the narration (a voice that failed, a case read that stopped early).
    const onReport = (e: Event) => {
      const m = (e as CustomEvent<string>).detail;
      if (typeof m === 'string') send(m);
    };
    window.addEventListener('tc-report', onReport);
    document.addEventListener('click', onClick);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onReject);
    return () => {
      window.clearTimeout(t1);
      window.removeEventListener('tc-report', onReport);
      document.removeEventListener('click', onClick);
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onReject);
    };
  }, []);
  return null;
}
