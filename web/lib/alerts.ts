import { WAREHOUSE_URL } from './live';

/** The public alerts service (a Supabase edge function). Contact details go only there. */
export async function alertsCall<T = Record<string, unknown>>(action: string, body: Record<string, unknown> = {}): Promise<T & { error?: string }> {
  try {
    const r = await fetch(`${WAREHOUSE_URL}/functions/v1/alerts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...body }),
    });
    return (await r.json()) as T & { error?: string };
  } catch {
    return { error: 'The alerts service could not be reached. Please try again.' } as T & { error?: string };
  }
}

export type ChannelInfo = { live: boolean; note: string; key?: string };
export type AlertsConfig = { notice_version: string; channels: Record<'telegram' | 'push' | 'email' | 'sms' | 'call', ChannelInfo> };

/** The private token in a link's #t= part (kept out of server logs because it is after the #). */
export function hashToken(): string | null {
  if (typeof window === 'undefined') return null;
  const m = window.location.hash.match(/(?:^#|&)t=([A-Za-z0-9_-]{20,64})/);
  return m ? m[1] : null;
}

function b64ToBytes(b64: string): Uint8Array {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Ask this browser for notification permission and a push subscription. */
export async function pushSubscription(publicKey: string): Promise<PushSubscriptionJSON | string> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window))
    return 'This browser cannot show notifications. On iPhone, add the site to your Home Screen first, then open it from there.';
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return 'Notifications were not allowed in this browser.';
  const reg = await navigator.serviceWorker.register('/alerts-sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;
  const existing = await reg.pushManager.getSubscription();
  const sub = existing ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) as BufferSource }));
  return sub.toJSON();
}
