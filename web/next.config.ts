import type { NextConfig } from 'next';

// Static files only, so the site can live on Cloudflare Pages (Ike, 28 Dec: "No, Cloudflare"). The
// security headers that were set here are in public/_headers, which Cloudflare Pages reads.
const nextConfig: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  reactStrictMode: true,
  transpilePackages: ['three', 'three-globe'],
};

export default nextConfig;
