'use client';
/**
 * Tells Siza, the help desk agent, when the page breaks in a visitor's browser: the page path, the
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
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onReject);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onReject);
    };
  }, []);
  return null;
}
