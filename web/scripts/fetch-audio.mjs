// Before a build, fetch the narration clips named in public/audio/manifest.json.
// The pipeline keeps the clips on the repo's "audio" branch (one commit, replaced each refresh),
// so the main branch stays small. The manifest records which commit holds the current clips.
// Any failure is non-fatal: the site then speaks with the device's own voice.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = 'IkechukwuObi/threat-city-africa';
const dir = join(process.cwd(), 'public', 'audio');

async function main() {
  let ref;
  try {
    ref = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).audio_ref;
  } catch {
    console.log('fetch-audio: no manifest, skipping');
    return;
  }
  if (!ref || !/^[a-f0-9]{40}$/.test(ref)) {
    console.log('fetch-audio: manifest names no clip commit, skipping');
    return;
  }
  const have = readdirSync(dir).filter((f) => f.endsWith('.mp3')).length;
  const res = await fetch(`https://codeload.github.com/${REPO}/tar.gz/${ref}`);
  if (!res.ok) {
    console.log(`fetch-audio: clips not fetched (${res.status}); ${have} local clips kept`);
    return;
  }
  const tmp = mkdtempSync(join(tmpdir(), 'tca-audio-'));
  const tgz = join(tmp, 'clips.tgz');
  writeFileSync(tgz, Buffer.from(await res.arrayBuffer()));
  const out = spawnSync('tar', ['-xzf', tgz, '-C', dir, '--strip-components=1', '--wildcards', '*.mp3'], {
    stdio: 'inherit',
  });
  rmSync(tmp, { recursive: true, force: true });
  const got = readdirSync(dir).filter((f) => f.endsWith('.mp3')).length;
  console.log(`fetch-audio: ${out.status === 0 ? 'ok' : 'tar failed'}, ${got} clips in public/audio`);
}

main().catch((err) => console.log(`fetch-audio: skipped (${err.message})`));
