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
import Guide from "@/components/Guide";
import SiteMenu from "@/components/SiteMenu";
import ErrorBeacon from '@/components/ErrorBeacon';
import BuildWatch from "@/components/BuildWatch";

export const metadata: Metadata = {
  title: 'Threat City Africa',
  description:
    'AI driven Cyber Intelligence Centre for Africa: live intelligence fusion, medallion data pipeline, anomaly detection and an AI assisted analyst, in 3D.',
  robots: { index: false, follow: false },
  metadataBase: new URL('https://threat-city-africa.ikeobi31.workers.dev'),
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
        <link rel="preconnect" href="https://tiles.openfreemap.org" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://s3.amazonaws.com" crossOrigin="anonymous" />
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{document.documentElement.dataset.skin=localStorage.getItem('tc-skin')||'africa'}catch(e){document.documentElement.dataset.skin='africa'}" +
              // Day or night: follows sunrise and sunset in Johannesburg, unless chosen for this visit only.
              ";try{localStorage.removeItem('tc-theme');var t=sessionStorage.getItem('tc-theme-pick');if(t!=='day'&&t!=='night'){var S=[[320,1145],[345,1130],[365,1100],[380,1070],[395,1050],[410,1045],[410,1055],[395,1070],[365,1085],[335,1100],[315,1120],[310,1140]];var d=new Date(Date.now()+72e5),m=d.getUTCHours()*60+d.getUTCMinutes(),r=S[d.getUTCMonth()];t=m>=r[0]&&m<r[1]?'day':'night'}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='night'}",
          }}
        />
      </head>
      <body>
        <ErrorBeacon />
        <BuildWatch />
        {children}
        <SiteMenu />
        <Guide />
      </body>
    </html>
  );
}
