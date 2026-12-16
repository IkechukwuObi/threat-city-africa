// Loads DB-IP Lite (CC BY 4.0, https://db-ip.com) into the geo tables the attack refresh reads.
// Country ranges come from the @ip-location-db/dbip-country npm package; South African
// provinces come from pipeline/reference/dbip-za-provinces.csv in the repo (built from DB-IP's
// city database). Run by hand once a month, in parts: ?what=za, or ?what=country&part=0..5.

const UA = "threat-city-pipeline/0.1 (portfolio research project)";
const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = (() => {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); if (k.default) return k.default as string; } catch { /* */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const H: Record<string, string> = KEY.startsWith("sb_")
  ? { apikey: KEY, "Content-Type": "application/json" }
  : { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
const ZA_CSV = "https://raw.githubusercontent.com/IkechukwuObi/threat-city-africa/main/pipeline/reference/dbip-za-provinces.csv";
const PART = 60000;

async function keyOk(req: Request) {
  const given = req.headers.get("x-desk-key");
  if (!given) return false;
  const r = await fetch(`${URL_}/rest/v1/desk_runner?select=key&id=eq.1`, { headers: H });
  return r.ok && (await r.json())[0]?.key === given;
}

async function countryCsv(): Promise<string> {
  const meta = await (await fetch("https://registry.npmjs.org/@ip-location-db/dbip-country/latest", { headers: { "User-Agent": UA } })).json();
  const res = await fetch(meta.dist.tarball, { headers: { "User-Agent": UA } });
  const tar = new Uint8Array(await new Response(res.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  let off = 0;
  while (off + 512 <= tar.length) {
    const name = new TextDecoder().decode(tar.subarray(off, off + 100)).replace(/\0.*$/s, "");
    if (!name) break;
    const size = parseInt(new TextDecoder().decode(tar.subarray(off + 124, off + 136)).replace(/\0.*$/s, "").trim(), 8);
    if (name.endsWith("dbip-country-ipv4-num.csv")) return new TextDecoder().decode(tar.subarray(off + 512, off + 512 + size));
    off += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error("country csv not found in the package");
}

async function insert(table: string, rows: unknown[]) {
  for (let i = 0; i < rows.length; i += 20000) {
    const r = await fetch(`${URL_}/rest/v1/${table}?on_conflict=start_ip`, { method: "POST", headers: { ...H, Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify(rows.slice(i, i + 20000)) });
    if (!r.ok) throw new Error(`${table} ${r.status} ${await r.text()}`);
  }
}

Deno.serve(async (req) => {
  if (!(await keyOk(req))) return new Response("forbidden", { status: 403 });
  const u = new URL(req.url);
  const what = u.searchParams.get("what");
  if (what === "za") {
    const text = await (await fetch(ZA_CSV, { headers: { "User-Agent": UA } })).text();
    const rows = text.trim().split("\n").slice(1).map((l) => { const [s, e, p] = l.split(","); return { start_ip: +s, end_ip: +e, province: p }; }).filter((r) => r.province);
    await insert("geo_za", rows);
    return Response.json({ ok: true, what, rows: rows.length });
  }
  if (what === "country") {
    const part = +(u.searchParams.get("part") ?? 0);
    const lines = (await countryCsv()).trim().split("\n");
    const slice = lines.slice(part * PART, (part + 1) * PART).map((l) => { const [s, e, c] = l.split(","); return { start_ip: +s, end_ip: +e, iso2: c }; });
    await insert("geo_country", slice);
    return Response.json({ ok: true, what, part, rows: slice.length, total: lines.length, more: (part + 1) * PART < lines.length });
  }
  return new Response("say what=za or what=country&part=N", { status: 400 });
});
