// MapLibre 6 loads its tile worker as a separate file next to the bundle. Next.js does not copy it,
// so we serve the installed version from public/ and point MapLibre at it (see DeepZoom.tsx).
import { copyFileSync, mkdirSync } from 'node:fs';
mkdirSync('public/maplibre', { recursive: true });
copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs', 'public/maplibre/maplibre-gl-worker.mjs');
console.log('Copied the MapLibre worker to public/maplibre');
