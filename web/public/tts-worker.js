// Runs the Kokoro 82M voice model (Apache 2.0) in a background thread of the visitor's browser.
// The model (about 92 MB) and each voice are fetched once and kept in the browser cache.
// Messages in: { type: "load" }, { type: "lexicon", map } and { type: "say", id, text, voice, speed }.
// The lexicon maps South African respellings to exact Kokoro sounds, so names like Gqeberha and
// Lwazi are said the same way as in the pre-made clips. (The bundle in /vendor is kokoro-js 1.2.1,
// changed only to also export its phonemize function.)
// Messages out: { type: "progress", loaded, total }, { type: "ready", device },
// { type: "audio", id, wav, seconds }, { type: "error", id, message }.
import { KokoroTTS, phonemize } from "/vendor/kokoro.web.js";

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
let tts = null;
let loading = null;
// One line at a time: lines queue up in the order they were asked for.
let chain = Promise.resolve();
let LEX = {};
let LEX_RE = null;

// Sounds for a line that holds lexicon words; null when it holds none.
async function sounds(text, voice) {
  if (!LEX_RE) return null;
  const parts = text.split(LEX_RE);
  if (parts.length === 1) return null;
  const lang = voice[0] === "b" ? "b" : "a";
  let out = "";
  for (const p of parts) {
    if (!p) continue;
    let s;
    if (LEX[p]) s = LEX[p];
    else if (/[A-Za-z0-9]/.test(p)) s = (await phonemize(p, lang)).trim();
    else { out += p.trim(); continue; }
    out += (out && !out.endsWith(" ") ? " " : "") + s;
  }
  return out;
}

function load() {
  if (loading) return loading;
  const files = {};
  loading = KokoroTTS.from_pretrained(MODEL, {
    dtype: "q8",
    device: "wasm",
    progress_callback: (p) => {
      if (p && p.file && p.total) {
        files[p.file] = { loaded: p.loaded ?? 0, total: p.total };
        let loaded = 0, total = 0;
        for (const f of Object.values(files)) { loaded += f.loaded; total += f.total; }
        self.postMessage({ type: "progress", loaded, total });
      }
    },
  }).then((m) => {
    tts = m;
    self.postMessage({ type: "ready", device: "wasm" });
    return m;
  });
  loading.catch((e) => {
    loading = null;
    self.postMessage({ type: "error", id: null, message: String((e && e.message) || e).slice(0, 200) });
  });
  return loading;
}

self.onmessage = (e) => {
  const m = e.data || {};
  if (m.type === "load") { load().catch(() => undefined); return; }
  if (m.type === "lexicon") {
    LEX = m.map || {};
    const keys = Object.keys(LEX).sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&"));
    LEX_RE = keys.length ? new RegExp(`\\b(${keys.join("|")})\\b`) : null;
    return;
  }
  if (m.type !== "say") return;
  chain = chain.then(async () => {
    try {
      const model = await load();
      const ph = await sounds(m.text, m.voice);
      const audio = ph
        ? await model.generate_from_ids(model.tokenizer(ph, { truncation: true }).input_ids, { voice: m.voice, speed: m.speed || 1 })
        : await model.generate(m.text, { voice: m.voice, speed: m.speed || 1 });
      const wav = audio.toWav();
      const seconds = audio.audio.length / audio.sampling_rate;
      self.postMessage({ type: "audio", id: m.id, wav, seconds }, [wav]);
    } catch (err) {
      self.postMessage({ type: "error", id: m.id, message: String((err && err.message) || err).slice(0, 200) });
    }
  });
};
