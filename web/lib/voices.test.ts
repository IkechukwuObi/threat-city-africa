import { describe, expect, it } from 'vitest';
import { AGENT_VOICES, KOKORO_VOICES, checkVoices, spoken, voiceOf } from './voices';
import { PLAN } from './agents';

describe('agent voices', () => {
  it('gives every agent on the plan its own real Kokoro voice', () => {
    const agents = [...new Set(PLAN.map((p) => p.agent))];
    for (const a of agents) expect(AGENT_VOICES.some((v) => v.agent === a)).toBe(true);
    expect(new Set(AGENT_VOICES.map((v) => v.voice)).size).toBe(AGENT_VOICES.length);
    for (const v of AGENT_VOICES) expect(KOKORO_VOICES).toContain(v.voice);
  });
  it('finds a voice by name, roster key or old name', () => {
    expect(voiceOf('Khetha').voice).toBe('am_michael');
    expect(voiceOf('sentinel').agent).toBe('Khetha');
    expect(voiceOf('Lungisa agent').agent).toBe('Johan');
  });
  it('reads the desk shorthand aloud and drops links', () => {
    const s = spoken("Apply the vendor's fix for CVE-2026-152070 as published at https://a.example/x and https://b.example/y. Case TC-20261218-069 is at L2.");
    expect(s).toBe("Apply the vendor's fix for C V E 2026, 152070. Case 69 is at Level 2.");
    expect(spoken('The SOC lead, from CISA KEV.')).toBe('The sock lead, from Sissa K E V.');
  });
  it('flags an open case line whose speaker has no voice', () => {
    const soc = { cases: [{ id: 'c', state: 'Triaged', thread: [{ agent: 'Izwi' }, { agent: 'Nobody' }] }] };
    const f = checkVoices(['Izwi'], soc, { engine: 'Kokoro 82M' });
    expect(f.find((x) => /no voice of their own/.test(x.finding))?.ok).toBe(false);
    expect(checkVoices(['Izwi'], { cases: [] }, { engine: 'Kokoro 82M' }).every((x) => x.ok)).toBe(true);
  });
});

describe('sentence chunks', () => {
  it('splits a long line by sentence and keeps short ones together', async () => {
    const { chunks } = await import('./voice');
    expect(chunks('Scored 88. Case opened from a new finding on the CISA list today. It stays high.')).toEqual(['Scored 88. Case opened from a new finding on the CISA list today.', 'It stays high.']);
    expect(chunks('One line only')).toEqual(['One line only']);
  });
});
