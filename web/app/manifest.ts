import type { MetadataRoute } from "next";
export const dynamic = 'force-static';

// Lets the site install from the browser, like an app (Ike, 22 Dec). App stores come later.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Threat City Africa",
    short_name: "Threat City",
    description: "South Africa's live cyber newsroom inside a working AI run SOC, on real public threat data.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#0d1210",
    theme_color: "#150d09",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
