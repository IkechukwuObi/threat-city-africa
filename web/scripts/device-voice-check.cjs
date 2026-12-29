// Device voice check (29 Dec). Lines with no pre-made clip are voiced on the visitor's own device by
// the open source model (public/tts-worker.js). This opens the voices page on a phone, a tablet and a
// laptop screen, presses Play the way a visitor would, and checks that the model loads from this site
// alone (no request to Hugging Face or a CDN). It then has the same worker say two case lines, keeps
// the sound, transcribes it with Whisper base.en (sherpa-onnx, Apache 2.0) and compares the words.
//
// Usage: SITE=http://localhost:3124 ASR=/path/to/sherpa-onnx-whisper-base.en PLAYWRIGHT=... \
//   CHROMIUM=... node scripts/device-voice-check.cjs OUT_DIR
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const SITE = process.env.SITE || 'http://localhost:3000';
const OUT = process.argv[2] || 'device-voice-out';
fs.mkdirSync(OUT, { recursive: true });
const DEVICES = [
  ['phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }],
  ['tablet', { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }],
  ['laptop', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }],
];
// Each line as written, and the words and the name that must be heard.
const LINES = [
  { who: 'Narrator', voice: 'am_adam', text: "Hey, welcome to Threat City Africa, South Africa's live cyber newsroom.", want: ['welcome', 'threat', 'city', 'africa', 'cyber', 'newsroom'], name: ['welcome'] },
  { who: 'Kagiso', voice: 'am_michael', text: 'Kagiso here. This case scored sixty one, so it goes to the top of the list.', want: ['case', 'scored', 'top', 'list'], name: ['kagiso', 'kagisso', 'kageeso', 'ka giso', 'kaghiso', 'kagheeso', 'kaguis'] /* Whisper writes the Setswana name as "Kaguis saw" */ },
  { who: 'Thandi', voice: 'af_heart', text: 'Thandi here. Reset the passwords staff reused, and turn on multi factor sign in.', want: ['reset', 'password', 'staff', 'multi', 'factor', 'sign'], name: ['thandi', 'tandi', 'tandy', 'tahndi', 'tundi', 'thandie', 'tandee'] },
];
const own = new URL(SITE).host;
// The site's own word list and respellings (lib/voices.ts), so the worker hears exactly what visitors' phones send.
const SITE_VOICE = JSON.parse(execFileSync('npx', ['-y', 'tsx', '-e', `import { LEXICON_IPA, spoken } from ${JSON.stringify(path.join(__dirname, '../lib/voices.ts'))}; console.log(JSON.stringify({ lex: LEXICON_IPA, said: ${JSON.stringify(LINES.map((l) => l.text))}.map(spoken) }))`]).toString());
LINES.forEach((l, i) => { l.said = SITE_VOICE.said[i]; });

(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
  let fail = 0;
  const report = [];
  for (const [name, opts] of DEVICES) {
    const ctx = await b.newContext(opts);
    const p = await ctx.newPage();
    const outside = new Set();
    p.on('request', (r) => { const h = new URL(r.url()).host; if (h !== own && /huggingface|jsdelivr|hf\.co|xethub/.test(h)) outside.add(h); });
    ctx.on('serviceworker', () => {});
    await p.goto(`${SITE}/voices/`, { waitUntil: 'domcontentloaded' });
    await p.getByRole('button', { name: "Play Kagiso's voice" }).click();
    const t0 = Date.now();
    let status = '';
    for (;;) {
      status = (await p.locator('[role=status]').first().innerText().catch(() => '')) || '';
      if (/ready|could not run/i.test(status) || Date.now() - t0 > 180000) break;
      await p.waitForTimeout(1000);
    }
    const loadS = Math.round((Date.now() - t0) / 1000);
    const okLoad = /ready/i.test(status) && !/could not/i.test(status);
    // Same worker, two lines, the sound kept for the transcript.
    const wavs = await p.evaluate(async ([lines, lex]) => {
      const w = new Worker('/tts-worker.js', { type: 'module' });
      w.postMessage({ type: 'lexicon', map: lex });
      const out = [];
      try {
      for (const [i, l] of lines.entries()) {
        // A worker that stops, or a line that never comes back, fails the check instead of hanging it.
        const wav = await new Promise((res, rej) => {
          const t = setTimeout(() => rej(new Error('no audio within 120 s')), 120000);
          w.onmessage = (e) => { const m = e.data || {}; if (m.type === 'audio' && m.id === i) { clearTimeout(t); res(m.wav); } if (m.type === 'error') { clearTimeout(t); rej(new Error(m.message)); } };
          w.onerror = (e) => { clearTimeout(t); rej(new Error(e.message || 'the voice worker stopped')); };
          w.postMessage({ type: 'say', id: i, text: l.said, voice: l.voice, speed: 1 });
        });
        let s = ''; const u = new Uint8Array(wav); for (let k = 0; k < u.length; k += 0x8000) s += String.fromCharCode(...u.subarray(k, k + 0x8000));
        out.push(btoa(s));
      }
      } finally { w.terminate(); }
      return out;
    }, [LINES, SITE_VOICE.lex]).catch((e) => { console.log(name, 'worker failed:', String(e)); return []; });
    const heard = [];
    for (const [i, l] of LINES.entries()) {
      if (!wavs[i]) { heard.push({ who: l.who, ok: false, text: '(no sound)' }); continue; }
      const f = path.join(OUT, `${name}-${l.who}.wav`), f16 = f.replace('.wav', '.16k.wav');
      fs.writeFileSync(f, Buffer.from(wavs[i], 'base64'));
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', f, '-ac', '1', '-ar', '16000', f16]);
      const text = process.env.ASR ? execFileSync(process.env.ASR_PY || 'python3', [path.join(__dirname, 'asr.py'), process.env.ASR, f16]).toString().trim() : '';
      const low = text.toLowerCase().replace(/[^a-z ]/g, ' ');
      const words = l.want.filter((x) => low.includes(x)).length;
      const nameOk = l.name.some((n) => low.includes(n));
      heard.push({ who: l.who, ok: words === l.want.length && nameOk, text, words: `${words}/${l.want.length}`, nameOk });
    }
    const pass = okLoad && !outside.size && heard.every((h) => h.ok);
    if (!pass) fail++;
    report.push({ device: name, pass, status, load_seconds: loadS, outside_hosts: [...outside], heard });
    await p.screenshot({ path: path.join(OUT, `${name}-voices.png`) });
    await ctx.close();
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(fail ? 1 : 0);
})();
