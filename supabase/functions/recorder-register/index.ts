// Recorder hand-off (Ike, 1 Jan: "there can't be any manual processes... I can't be updating these
// things myself"). The recorder on Ike's laptop sits behind a Cloudflare quick tunnel whose address
// changes on every restart. The laptop calls this endpoint when the tunnel starts and every 5 minutes
// after, so voice-render always knows where the recorder is, with no one copying an address by hand.
//
// POST { "url": "https://<name>.trycloudflare.com" } with header x-recorder-key (or x-tunnel-key).
// - The key is checked against its SHA-256 in voice_config.register_key_sha256. Only the hash lives
//   here; the key itself stays on the laptop. It can do one thing: point voice-render at a recorder.
// - The address must be an https trycloudflare.com address that answers the recorder's health check.
// - Each change of address is logged in recorder_log, which Themba reads.

const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = (() => {
  try {
    const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (k.default) return k.default as string;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const H: Record<string, string> = KEY.startsWith("sb_")
  ? { apikey: KEY, "Content-Type": "application/json" }
  : { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
const TUNNEL = /^https:\/\/[a-z0-9-]{3,80}\.trycloudflare\.com\/?$/;

async function sha256(text: string) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
const json = (body: unknown, status = 200) => Response.json(body, { status });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);
  // The laptop's Windows task sends x-tunnel-key; the bash and PowerShell scripts here send x-recorder-key.
  const given = req.headers.get("x-recorder-key") ?? req.headers.get("x-tunnel-key") ?? "";
  const cfgRes = await fetch(`${URL_}/rest/v1/voice_config?select=register_key_sha256,recorder_url&id=eq.1`, { headers: H });
  const cfg = cfgRes.ok ? ((await cfgRes.json()) as { register_key_sha256?: string | null; recorder_url?: string | null }[])[0] : null;
  const want = cfg?.register_key_sha256 ?? "";
  if (!given || !/^[a-f0-9]{64}$/.test(want) || !same(await sha256(given), want)) return json({ ok: false, error: "forbidden" }, 403);

  const body = await req.json().catch(() => ({}));
  const url = typeof body?.url === "string" ? body.url.trim().replace(/\/$/, "") : "";
  if (!TUNNEL.test(url)) return json({ ok: false, error: "the address must be https://<name>.trycloudflare.com" }, 400);

  // The recorder answers {"ok": true, ...} on a plain GET once its voices are loaded.
  let health: { ok?: boolean } | null = null;
  try {
    const r = await fetch(url + "/", { signal: AbortSignal.timeout(15000), headers: { "User-Agent": "threat-city-pipeline/0.1 (portfolio research project)" } });
    health = r.ok ? await r.json() : null;
  } catch { health = null; }
  if (!health?.ok) return json({ ok: false, error: "the recorder did not answer its health check at that address" }, 422);

  const now = new Date().toISOString();
  const changed = (cfg?.recorder_url ?? "").replace(/\/$/, "") !== url;
  await fetch(`${URL_}/rest/v1/voice_config?id=eq.1`, { method: "PATCH", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ recorder_url: url, recorder_seen_at: now, recorder_down_since: null }) });
  if (changed) {
    await fetch(`${URL_}/rest/v1/recorder_log`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ at: now, url, event: "new address from the laptop" }) });
    // Record the waiting lines now, at the new address.
    const desk = await fetch(`${URL_}/rest/v1/desk_runner?select=key&id=eq.1`, { headers: H }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    if (desk[0]?.key) {
      const run = fetch(`${URL_}/functions/v1/voice-render`, { method: "POST", headers: { "Content-Type": "application/json", "x-desk-key": desk[0].key }, body: JSON.stringify({ reason: "change:recorder-address" }) }).catch(() => undefined);
      // deno-lint-ignore no-explicit-any
      (globalThis as any).EdgeRuntime?.waitUntil?.(run);
    }
  }
  return json({ ok: true, url, changed, at: now });
});
