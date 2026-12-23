'use client';

import { useEffect, useState } from 'react';
import { getLive } from '../lib/live';
import { caseVoiceCoverage } from '../lib/voices';

type Cov = ReturnType<typeof caseVoiceCoverage> & { at: number };

/** Every open case, checked for voice every 30 seconds while the admin page is open (Ike, 23 Dec:
 * "every time a case opens, you can hear that the voice is running ... see those things on the admin
 * side in real time"). A case plays fully when every line its agents say has a recorded clip. */
export default function CaseVoices() {
  const [cov, setCov] = useState<Cov | null>(null);
  useEffect(() => {
    let live = true;
    const look = () =>
      Promise.all([getLive<unknown>('/data/soc.json', 'soc.json'), getLive<unknown>('/data/voice.json', 'voice.json')])
        .then(([soc, voice]) => live && setCov({ ...caseVoiceCoverage(soc, voice), at: Date.now() }))
        .catch(() => undefined);
    look();
    const id = window.setInterval(look, 30000);
    return () => { live = false; window.clearInterval(id); };
  }, []);
  if (!cov) return <p className="adm-sub">Checking every open case for voice...</p>;
  const ok = !cov.missing.length;
  return (
    <section aria-label="Case voices">
      <h2>Case voices</h2>
      <p className={ok ? 'adm-ok' : 'adm-bad'}>
        {ok ? `All ${cov.cases} open cases play fully in recorded voices.` : `${cov.complete} of ${cov.cases} open cases play fully. ${cov.missing.length} still have silent lines until the next clip batch.`}
      </p>
      {!ok && (
        <ul className="adm-sub">
          {cov.missing.map((m) => <li key={m.id}>{m.id}: {m.lines} of {m.of} lines have no clip yet</li>)}
        </ul>
      )}
      <p className="adm-sub">Checked {new Date(cov.at).toLocaleTimeString('en-ZA', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}, again every 30 seconds.</p>
    </section>
  );
}
