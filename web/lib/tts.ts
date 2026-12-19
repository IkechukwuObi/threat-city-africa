/**
 * The open source voice engine on the visitor's device: Kokoro 82M in a background worker
 * (public/tts-worker.js). Nothing downloads until a voice is first asked for. Each line becomes a
 * WAV blob, kept for the visit, so a replay or the next listener of the same line is instant.
 */
import { spoken, voiceOf, LEXICON_IPA } from './voices';

export type TtsState = 'idle' | 'loading' | 'ready' | 'failed';

let worker: Worker | null = null;
let state: TtsState = 'idle';
let failure = '';
let progress = 0;
let seq = 0;
const waiting = new Map<number, { resolve: (url: string) => void; reject: (e: Error) => void }>();
const made = new Map<string, Promise<string>>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((f) => f());

/** Can this browser run the model at all (a worker with module support and WebAssembly)? */
export function ttsSupported(): boolean {
  return typeof window !== 'undefined' && 'Worker' in window && typeof WebAssembly === 'object';
}
export function ttsState(): { state: TtsState; progress: number; failure: string } {
  return { state, progress, failure };
}
/** Get told when the engine starts loading, makes progress, is ready or fails. */
export function onTts(f: () => void): () => void {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

function report(message: string) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('tc-report', { detail: message }));
}

function start(): Worker | null {
  if (worker) return worker;
  if (!ttsSupported()) {
    state = 'failed';
    failure = 'this browser cannot run the voice model';
    return null;
  }
  try {
    worker = new Worker('/tts-worker.js', { type: 'module' });
  } catch (e) {
    state = 'failed';
    failure = String(e).slice(0, 120);
    changed();
    return null;
  }
  worker.postMessage({ type: 'lexicon', map: LEXICON_IPA });
  state = 'loading';
  changed();
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data ?? {};
    if (m.type === 'progress' && m.total) {
      progress = Math.min(1, m.loaded / m.total);
      changed();
    } else if (m.type === 'ready') {
      state = 'ready';
      progress = 1;
      changed();
    } else if (m.type === 'audio') {
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      w?.resolve(URL.createObjectURL(new Blob([m.wav], { type: 'audio/wav' })));
    } else if (m.type === 'error') {
      if (m.id == null) {
        state = 'failed';
        failure = m.message;
        changed();
        report(`Voice check: the voice model did not load (${m.message})`);
        for (const [, w] of waiting) w.reject(new Error(m.message));
        waiting.clear();
        return;
      }
      const w = waiting.get(m.id);
      waiting.delete(m.id);
      w?.reject(new Error(m.message));
    }
  };
  worker.onerror = (e) => {
    state = 'failed';
    failure = e.message || 'the voice worker stopped';
    changed();
    report(`Voice check: the voice worker stopped (${failure})`);
    for (const [, w] of waiting) w.reject(new Error(failure));
    waiting.clear();
  };
  return worker;
}

/** Start fetching the model now (call from a tap, so the first line is not kept waiting). */
export function loadTts() {
  const w = start();
  w?.postMessage({ type: 'load' });
}

/** The line in the agent's voice, as a playable URL. Rejects if the engine cannot run. */
export function synth(text: string, who: string): Promise<string> {
  const v = voiceOf(who);
  const said = spoken(text);
  const key = `${v.voice}|${v.speed}|${said}`;
  const hit = made.get(key);
  if (hit) return hit;
  const w = start();
  if (!w) return Promise.reject(new Error(failure || 'no voice engine'));
  const id = ++seq;
  const p = new Promise<string>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    w.postMessage({ type: 'say', id, text: said, voice: v.voice, speed: v.speed });
  });
  made.set(key, p);
  p.catch(() => {
    made.delete(key);
    report(`Voice check: ${v.agent}'s voice (${v.voice}) failed on a line`);
  });
  return p;
}

/** Has this line already been made (so it plays at once)? */
export function isMade(text: string, who: string): boolean {
  const v = voiceOf(who);
  return made.has(`${v.voice}|${v.speed}|${spoken(text)}`);
}
