// Audio check (Ike, 24 Dec: "we're bad at voice checking"). Opens the site in a browser on a phone
// and a laptop screen, taps "Start the tour, with sound" the way a visitor would, and records the
// sound the site's voice player really plays (each clip routed through the page's audio graph into a
// recorder). Every played line is then transcribed with an open source speech model (Whisper base.en
// through sherpa-onnx, Apache 2.0) and compared with the words it should say. It also records which
// part of the desk was outlined while each line played, so a tour that talks without moving, or moves
// without talking, fails.
//
// Fails when: the intro is silent, a tour stop is missing or silent, a heard line is too far from
// its script, an agent's name is heard wrong, or the browser's own robot voice was used.
//
// Usage (local build, data from VOICE_FX and the site's built-in files):
//   SITE=http://localhost:3123 VOICE_FX=/tmp/afx/voice.json ASR=/path/to/sherpa-onnx-whisper-base.en \
//   ASR_PY=/path/to/python PLAYWRIGHT=... CHROMIUM=... node scripts/audio-check.cjs OUT_DIR
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium, devices } = require(process.env.PLAYWRIGHT || 'playwright');

const SITE = process.env.SITE || 'http://localhost:3000';
const OUT = process.argv[2] || 'audio-check-out';
const FX = process.env.VOICE_FX ? fs.readFileSync(process.env.VOICE_FX, 'utf8') : null;
const LIMIT_S = Number(process.env.AUDIO_CHECK_SECONDS || 420);
fs.mkdirSync(OUT, { recursive: true });

// Agent names: how the clips spell them for the voice, and the spellings that mean the name was heard right.
const NAMES = {
  'Tahn-dee': ['thandi', 'tandi', 'tandy', 'tahndi', 'tundi', 'thandie'],
  'Tem-bah': ['themba', 'temba', 'tembah', 'tember'],
  'Bah-leh-sah': ['palesa', 'balesa', 'belesa', 'balisa', 'palisa'],
  'Leh-rah-toh': ['lerato', 'lehrato', 'larato', 'lorato', 'le rato'],
  'See-po': ['sipho', 'sipo', 'seepo', 'see po'],
  'Ka-ghee-so': ['kagiso', 'kagisso', 'kageeso', 'ka giso'],
  'Bawn-gah-nee': ['bongani', 'bongarni', 'bon gani', 'bonganee'],
  'Mahnd-lah': ['mandla', 'mandela', 'mondla', 'mandlah'],
  'Too-meh-loh': ['tumelo', 'tumello', 'too melo', 'tumilo'],
  'Zah-neh-leh': ['zanele', 'zanelle', 'zaneleh', 'zanelli'],
  'Yo-hahn': ['johan', 'yohan', 'yohann', 'johann', 'yo han'],
  'Eh-eye': ['ai', 'a.i', 'a i', 'a-i'],
  'See-eye-ess-eh': ['cisa', 'c i s a', 'c.i.s.a', 'sisa', 'see i s a'],
};

const words = (s) => s.toLowerCase().replace(/[‘’']/g, "'").replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
// Words of the script that the listener heard, in order (longest common subsequence over words).
function overlap(script, heard) {
  const a = words(script), b = words(heard);
  if (!a.length) return 1;
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length] / a.length;
}
// The script as a listener would write it: respellings back to the real names, so they are not marked missing.
function plain(text) {
  let t = text;
  for (const [say, heard] of Object.entries(NAMES)) t = t.split(say).join(heard[0]);
  return t.replace(/\bsock\b/g, 'soc');
}

// Installed in the page before it loads: records what the voice player plays, line by line.
function hook() {
  const log = [];
  let ctx = null, dest = null, rec = null, chunks = [], t0 = 0;
  const ensure = () => {
    if (ctx) return;
    ctx = new AudioContext();
    dest = ctx.createMediaStreamDestination();
    rec = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus' });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.start(1000);
    t0 = performance.now();
  };
  const wired = new WeakSet();
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    try {
      ensure();
      if (ctx.state === 'suspended') ctx.resume();
      if (!wired.has(this)) {
        wired.add(this);
        const src = ctx.createMediaElementSource(this);
        src.connect(ctx.destination);
        src.connect(dest);
        this.addEventListener('ended', () => log.push({ ev: 'end', t: performance.now() - t0, src: this.src }));
        this.addEventListener('pause', () => log.push({ ev: 'pause', t: performance.now() - t0, src: this.src }));
      }
      log.push({ ev: 'play', t: performance.now() - t0, src: this.src || this.currentSrc, muted: this.muted });
    } catch (e) { log.push({ ev: 'hook-error', msg: String(e) }); }
    return play.call(this);
  };
  if (window.speechSynthesis) {
    const speak = window.speechSynthesis.speak.bind(window.speechSynthesis);
    window.speechSynthesis.speak = (u) => { if (u.text && u.text.trim()) log.push({ ev: 'robot-voice', t: ctx ? performance.now() - t0 : 0, text: u.text }); return speak(u); };
  }
  // Which intro title is on screen over the map.
  let title = '';
  setInterval(() => {
    const k = document.querySelector('.intro-card .intro-kicker')?.textContent?.trim() ?? '';
    if (k !== title) { title = k; log.push({ ev: 'title', t: ctx ? performance.now() - t0 : -1, title: k }); }
  }, 100);
  // Which part of the desk is outlined, and where it sits on the screen.
  let lit = '';
  setInterval(() => {
    const el = document.querySelector('.guide-tour, .guide-hl');
    const cls = el ? [...el.classList].filter((c) => !c.startsWith('guide-')).slice(0, 2).join('.') : '';
    if (cls !== lit) {
      lit = cls;
      const r = el?.getBoundingClientRect();
      log.push({ ev: 'lit', t: ctx ? performance.now() - t0 : -1, part: cls, onScreen: r ? r.bottom > 0 && r.top < innerHeight : false });
    }
  }, 250);
  window.__tcAudio = {
    log,
    stop: () => new Promise((res) => {
      if (!rec) return res(null);
      rec.onstop = async () => {
        const buf = await new Blob(chunks, { type: 'audio/webm' }).arrayBuffer();
        let s = '';
        const u8 = new Uint8Array(buf);
        for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
        res(btoa(s));
      };
      rec.stop();
    }),
  };
}

function transcribe(wav) {
  const py = process.env.ASR_PY || 'python3';
  const out = execFileSync(py, ['-I', path.join(__dirname, 'asr.py'), process.env.ASR, wav], { encoding: 'utf8', maxBuffer: 1 << 24 });
  return out.trim();
}

(async () => {
  const fx = FX ? JSON.parse(FX) : null;
  const textOf = new Map(Object.entries(fx?.clips ?? {}).map(([k, f]) => [f, k.split('|').slice(2).join('|')]));
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined, args: ['--no-sandbox', '--no-zygote', '--use-gl=swiftshader'], ignoreDefaultArgs: ['--mute-audio'] });
  const results = [];
  const screens = (process.env.AUDIO_SCREENS || 'phone,laptop').split(',');
  for (const [name, opts] of [['phone', devices['Pixel 7']], ['laptop', { viewport: { width: 1440, height: 900 } }]].filter(([n]) => screens.includes(n))) {
    const ctx = await b.newContext(opts);
    if (fx) {
      await ctx.route(/supabase\.co\/rest\/v1\/site_files.*name=eq\.voice\.json/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ body: fx }]) }));
      await ctx.route(/supabase\.co\/rest\/v1\/site_files(?!.*voice\.json)|huggingface|openfreemap/, (r) => r.abort());
    }
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.addInitScript(hook);
    await p.goto(`${SITE}/?intro=1`);
    const start = p.getByRole('button', { name: /start the tour, with sound/i }).first();
    await start.waitFor({ timeout: 30000 });
    await p.waitForTimeout(1500);
    await p.screenshot({ path: path.join(OUT, `${name}-1-landing.png`) });
    await start.click();
    // Listen until the tour's closing line has played, or the time runs out.
    const t = Date.now();
    let shot = 2;
    let lastLit = '';
    while (Date.now() - t < LIMIT_S * 1000) {
      await p.waitForTimeout(1000);
      const st = await p.evaluate(() => {
        const l = window.__tcAudio.log;
        const lit = [...l].reverse().find((x) => x.ev === 'lit');
        return { lit: lit?.part ?? '', n: l.length, last: l[l.length - 1] };
      });
      if (st.lit !== lastLit && st.lit) { lastLit = st.lit; if (shot < 30) await p.screenshot({ path: path.join(OUT, `${name}-${String(shot++).padStart(2, '0')}-${st.lit.replace(/[^a-z0-9-]/gi, '_')}.png`) }); }
      const done = await p.evaluate(() => {
        const l = window.__tcAudio.log;
        const plays = l.filter((x) => x.ev === 'play');
        const last = l[l.length - 1];
        return plays.length > 3 && last && (last.ev === 'end' || last.ev === 'pause') && !document.querySelector('.guide-tour') && !document.querySelector('.intro');
      });
      if (done) { await p.waitForTimeout(Number(process.env.AUDIO_QUIET_MS || 20000)); const still = await p.evaluate(() => { const l = window.__tcAudio.log; return l[l.length - 1].ev; }); if (still === 'end' || still === 'pause') break; }
    }
    const b64 = await p.evaluate(() => window.__tcAudio.stop());
    const log = await p.evaluate(() => window.__tcAudio.log);
    await ctx.close();
    const webm = path.join(OUT, `${name}.webm`);
    const wav = path.join(OUT, `${name}.wav`);
    if (!b64) { results.push({ name, fail: ['nothing played at all'] }); continue; }
    fs.writeFileSync(webm, Buffer.from(b64, 'base64'));
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', webm, '-ac', '1', '-ar', '16000', wav]);
    // One heard line per played clip: from its start to its end (or the next play).
    const plays = log.filter((x) => x.ev === 'play' && !/^data:/.test(x.src));
    const lines = [];
    for (let i = 0; i < plays.length; i++) {
      const s = plays[i].t / 1000;
      const endEv = log.find((x) => (x.ev === 'end' || x.ev === 'pause') && x.t > plays[i].t && x.src === plays[i].src);
      const e = Math.min(endEv ? endEv.t / 1000 : Infinity, i + 1 < plays.length ? plays[i + 1].t / 1000 : Infinity, s + 29);
      const seg = path.join(OUT, `${name}-line${i}.wav`);
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(Math.max(0, s - 0.1)), '-to', String(e + 0.3), '-i', wav, seg]);
      const vol = execFileSync('ffmpeg', ['-i', seg, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).toString();
      const file = (plays[i].src.match(/([a-f0-9]{16}\.mp3)/) || [])[1];
      const script = (file && textOf.get(file)) || '';
      const heard = transcribe(seg);
      const litAt = [...log].filter((x) => x.ev === 'lit' && x.t <= plays[i].t + 1500).pop();
      // The intro title on screen half a second after she starts the line.
      const titleAt = [...log].filter((x) => x.ev === 'title' && x.t <= plays[i].t + 700).pop();
      lines.push({ at: Math.round(s), title: titleAt?.title ?? '', file, script, heard, match: script ? Math.round(overlap(plain(script), heard) * 100) : null, part: litAt?.part || '', onScreen: litAt?.onScreen ?? null });
      fs.unlinkSync(seg);
      void vol;
    }
    const robot = log.filter((x) => x.ev === 'robot-voice');
    const fail = [];
    const all = lines.map((l) => l.heard).join(' ').toLowerCase();
    if (!/welcome to threat city/.test(all)) fail.push('the welcome was not heard');
    if (!/show you around/.test(all)) fail.push('"let me show you around" was not heard');
    const tourParts = new Set(log.filter((x) => x.ev === 'lit' && x.part).map((x) => x.part));
    if (tourParts.size < 5) fail.push(`the tour outlined only ${tourParts.size} parts of the desk`);
    for (const l of lines) if (l.script && l.match < 60) fail.push(`line at ${l.at}s heard as "${l.heard}" (${l.match}% of "${l.script}")`);
    for (const l of lines) for (const [say, ok] of Object.entries(NAMES)) if (l.script.includes(say) && !ok.some((w) => l.heard.toLowerCase().includes(w))) fail.push(`name ${ok[0]} at ${l.at}s heard as "${l.heard}"`);
    // Sync: over the map, each intro line must have its own title on screen.
    const SYNC = [[/welcome to threat city/i, /, live$/i], [/agents catch/i, /how it works/i], [/top story/i, /latest headlines|attacks right now/i], [/show you around/i, /the newsroom/i]];
    for (const l of lines) for (const [said, shown] of SYNC) if (said.test(l.script) && !shown.test(l.title)) fail.push(`intro out of sync at ${l.at}s: she said "${l.script.slice(0, 40)}" while the title read "${l.title}"`);
    if (robot.length) fail.push(`${robot.length} lines used the browser's robot voice`);
    for (const l of lines) if (l.part && l.onScreen === false) fail.push(`at ${l.at}s she talked about ${l.part} while it was off screen`);
    results.push({ name, seconds: lines.length ? lines[lines.length - 1].at : 0, lines, parts: [...tourParts], robot, errors: errs, fail, tail: log.slice(-12) });
  }
  await b.close();
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(results, null, 2));
  for (const r of results) {
    console.log(`\n${r.name}: ${r.lines?.length ?? 0} lines heard over ${r.seconds ?? 0}s, ${r.parts?.length ?? 0} parts outlined, ${r.fail.length ? `FAIL (${r.fail.length})` : 'PASS'}`);
    for (const l of r.lines ?? []) console.log(`  ${String(l.at).padStart(4)}s ${String(l.match ?? '-').padStart(3)}% [${l.part || l.title}] ${l.heard}`);
    for (const f of r.fail) console.log(`  ! ${f}`);
  }
  process.exit(results.some((r) => r.fail.length) ? 1 : 0);
})();
