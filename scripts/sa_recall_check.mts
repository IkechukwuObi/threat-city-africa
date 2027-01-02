// SA recall check (23 Dec): real South African cyber headlines from Dec 2026 must each open a South African case on the first report, and world stories carried by SA outlets must stay world. Run: MOD=supabase/functions/desk-refresh/index.ts npx tsx scripts/sa_recall_check.mts
(globalThis as any).Deno = { env: { get: (k: string) => (k === "SUPABASE_SECRET_KEYS" ? "{}" : "x") }, serve: () => {} };
const mod = await import(process.env.MOD!);
const truth: [string, string][] = [
  ["MyBroadband", "IT professionals body in South Africa hit by data breach with ID numbers and email addresses exposed"],
  ["MyBroadband", "People who own houses or live in complexes and estates exposed by two data breaches at prominent managing agents"],
  ["MyBroadband", "South African digital bank hacked"],
  ["MyBroadband", "Another South African financial platform hacked"],
  ["MyBroadband", "Toys R Us and Le Creuset hit by data breach with South African names, email addresses, and purchase details stolen"],
  ["MyBroadband", "Hackers steal Mr Price customer data"],
  ["MyBroadband", "Parents and learners at top private and public schools in South Africa hit by data breach"],
  ["MyBroadband", "Hackers force critical South African infrastructure offline"],
  ["MyBroadband", "Hackers steal personal data of parents with children in top private school group"],
  ["MyBroadband", "Sasol issues ransomware attack statement"],
  ["News24", "Cyberattack rocks South Africa's ports as Transnet declares force majeure"],
  ["BusinessTech", "Pick n Pay asap! back online after six-day cyberattack shutdown"],
  ["TechCentral", "One of the world's top ransomware gangs stole Old Mutual customer data"],
  ["Daily Maverick", "Curro parents' banking details exposed in Amplifin cyber-attack"],
];
const world: [string, string][] = [
  ["BleepingComputer", "Voya Financial Discloses Data Breach Impacting Thousands"],
  ["MyBroadband", "Hackers behind Ivanti breach signed in to Microsoft tenants"],
  ["MyBroadband", "British tax agency was hacked and never told 8.5 million people their data was stolen"],
  ["MyBroadband", "Poland warns citizens to brace for disruption from cyberattacks"],
];
const mk = ([outlet, title]: [string, string], i: number) => {
  const local = !["BleepingComputer"].includes(outlet);
  const url = (local ? "https://" + outlet.toLowerCase().replace(/ /g, "") + ".co.za/news/" : "https://example.org/") + i;
  const conf = mod.saConf(local ? "local" : "world", `${title} ${url}`);
  return { id: "t" + i, title, summary: "", outlet, url, published: new Date(Date.now() - i * 6e5).toISOString(), sa_confidence: conf, sa: conf === "certain" || conf === "high", official: false, topic: "Cyber" };
};
let hit = 0;
for (const [i, t] of truth.entries()) {
  const f = await mod.breachFindings([mk(t, i)]);
  const ok = f.length > 0 && f[0].country === "South Africa";
  if (ok) hit++; else console.log("  missed:", t[1]);
}
console.log(`SA recall ${hit}/${truth.length}`);
for (const [i, t] of world.entries()) {
  const it = mk(t, 100 + i); const f = await mod.breachFindings([it]);
  console.log(`  world: ${t[1].slice(0, 50)} -> sa=${it.sa} case=${f.length ? f[0].country ?? "world" : "none"}`);
}
