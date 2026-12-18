/**
 * Where the site reads each refresh: the warehouse first (Supabase, read only for the public,
 * row level security on), so a refresh shows without a redeploy; the copy built into the site
 * second, so the page still works if the warehouse is down.
 */
export const WAREHOUSE_URL = 'https://zrzcjwnqibgowgodeimx.supabase.co';
// A publishable key: made for browsers, and it can only read what row level security allows.
export const PUBLISHABLE_KEY = 'sb_publishable_kSRRt0pal_bZ0KMZX9hQJA_WbPBzZrK';

async function fromWarehouse(name: string): Promise<unknown> {
  const r = await fetch(`${WAREHOUSE_URL}/rest/v1/site_files?select=body&name=eq.${encodeURIComponent(name)}`, {
    headers: { apikey: PUBLISHABLE_KEY },
    cache: 'no-store',
  });
  if (!r.ok) throw new Error(`warehouse ${name} ${r.status}`);
  const rows = (await r.json()) as { body: unknown }[];
  if (!rows.length) throw new Error(`warehouse ${name} missing`);
  return rows[0].body;
}

async function fromSite(path: string): Promise<unknown> {
  const r = await fetch(path, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return r.json();
}

/** One data file, newest copy first. `path` is the built in copy, such as /data/latest.json. */
export async function getLive<T>(path: string, name = path.split('/').pop() ?? path): Promise<T> {
  try {
    return (await fromWarehouse(name)) as T;
  } catch {
    return (await fromSite(path)) as T;
  }
}
