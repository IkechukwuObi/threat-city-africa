import type { NextConfig } from 'next';
import { existsSync, readFileSync } from 'node:fs';

// The build id that scripts/write-version.mjs stamped, so BuildWatch can spot a newer deploy.
const BUILD_ID = existsSync('.build-id') ? readFileSync('.build-id', 'utf8').trim() : 'dev';

// Static files only, so the site can live on Cloudflare Pages (Ike, 28 Dec: "No, Cloudflare"). The
// security headers that were set here are in public/_headers, which Cloudflare Pages reads.
const nextConfig: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  reactStrictMode: true,
  env: { NEXT_PUBLIC_BUILD_ID: BUILD_ID },
  transpilePackages: ['three', 'three-globe'],
};

export default nextConfig;
