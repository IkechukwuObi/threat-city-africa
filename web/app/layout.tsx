import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
// Ubuntu: the typeface named for the Southern African idea of shared humanity, open licence.
import '@fontsource/ubuntu/400.css';
import '@fontsource/ubuntu/500.css';
import '@fontsource/ubuntu/700.css';
import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Threat City Africa',
  description:
    'AI driven Cyber Intelligence Centre for Africa: live intelligence fusion, medallion data pipeline, anomaly detection and an AI assisted analyst, in 3D.',
  robots: { index: false, follow: false },
  metadataBase: new URL('https://threat-city-africa.vercel.app'),
  openGraph: {
    title: 'Threat City Africa',
    description: 'A live, AI run SOC on real South African and global threat intelligence: public attack feeds, exploited flaws and breach news.',
    images: [{ url: '/og.png', width: 1200, height: 630, alt: 'Threat City Africa, a SOC run by AI agents' }],
  },
  twitter: { card: 'summary_large_image', images: ['/og.png'] },
};

export const viewport: Viewport = { themeColor: '#150d09', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{document.documentElement.dataset.skin=localStorage.getItem('tc-skin')||'africa'}catch(e){document.documentElement.dataset.skin='africa'}",
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
