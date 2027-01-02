// Stamps each build so an open page can tell a newer one is live (Ike, 29 Dec: "I still can't see the
// updates on the City view" on a page opened before the deploy). The same id goes into the bundle
// (NEXT_PUBLIC_BUILD_ID, read in next.config.ts) and into /version.json, which is never cached.
import { writeFileSync } from 'node:fs';
const id = (process.env.WORKERS_CI_COMMIT_SHA || process.env.CF_PAGES_COMMIT_SHA || '').slice(0, 12) || `t${Date.now()}`;
writeFileSync('public/version.json', JSON.stringify({ build: id }));
writeFileSync('.build-id', id);
console.log(`Build id ${id}`);
