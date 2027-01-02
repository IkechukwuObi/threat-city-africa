// Loads DB-IP Lite (CC BY 4.0, https://db-ip.com) into the geo tables the attack refresh reads.
// Country ranges come from pipeline/reference/dbip-country-ipv4-num.csv.gz (DB-IP, via the
// @ip-location-db/dbip-country npm package); South African
// provinces and towns come from pipeline/reference/dbip-za-towns.csv in the repo (built from DB-IP's
// city database; a town is the ISP's location, so approximate, and its point is the town's median). Run by hand once a month, in parts: ?what=za, or ?what=country&part=0..8.

const UA = "threat-city-pipeline/0.1 (portfolio research project)";
const URL_ = Deno.env.get("SUPABASE_URL")!;
const KEY = (() => {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}"); if (k.default) return k.default as string; } catch { /* */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
})();
const H: Record<string, string> = KEY.startsWith("sb_")
  ? { apikey: KEY, "Content-Type": "application/json" }
  : { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" };
const ZA_CSV = "https://raw.githubusercontent.com/IkechukwuObi/threat-city-africa/main/pipeline/reference/dbip-za-towns.csv";
const PART = 40000;

async function keyOk(req: Request) {
  const given = req.headers.get("x-desk-key");
  if (!given) return false;
  const r = await fetch(`${URL_}/rest/v1/desk_runner?select=key&id=eq.1`, { headers: H });
  return r.ok && (await r.json())[0]?.key === given;
}

// The country CSV, kept gzipped in the repo (same DB-IP release as the npm package), so each
// part reads a 3 MB file instead of unpacking the whole 14 MB package.
const COUNTRY_GZ = "https://raw.githubusercontent.com/IkechukwuObi/threat-city-africa/main/pipeline/reference/dbip-country-ipv4-num.csv.gz";
async function countryCsv(): Promise<string> {
  const res = await fetch(COUNTRY_GZ, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`country csv ${res.status}`);
  return await new Response(res.body!.pipeThrough(new DecompressionStream("gzip"))).text();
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
    // Quoted town names may hold commas, so split on the first three commas and the last two.
    const rows = text.trim().split("\n").slice(1).map((l) => {
      const parts = l.split(",");
      const [s, e, p] = parts;
      const lng = parts.pop()!, lat = parts.pop()!;
      const town = parts.slice(3).join(",").replace(/^"|"$/g, "").replace(/""/g, '"');
      return { start_ip: +s, end_ip: +e, province: p, town: town || null, lat: lat ? +lat : null, lng: lng ? +lng : null };
    }).filter((r) => r.province);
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
