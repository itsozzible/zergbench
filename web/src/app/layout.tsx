import { Analytics } from '@vercel/analytics/next';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { earlyBallot } from '@/arena/early';
import { mono, orbit, space } from '@/brand/fonts';
import { siteDescription, siteName, siteUrl } from '@/lib/site';
import { Shell } from '@/shell/shell';
// Order matters: the cascade is base, then theme, then brand.
import './base.css';
import './theme.css';
import '@/brand/identity.css';

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: `${siteName} · Arena`, template: `${siteName} · %s` },
  description: siteDescription,
  applicationName: siteName,
  openGraph: { type: 'website', siteName, locale: 'en_US' },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

// The inline script changes data-theme before hydration, hence suppressHydrationWarning.
const savedTheme = `try {
  if (localStorage.getItem('zergbench.theme') === 'dark') document.documentElement.dataset.theme = 'dark';
} catch {}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      data-theme="light"
      className={`${space.variable} ${mono.variable} ${orbit.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: savedTheme }} />
        <script dangerouslySetInnerHTML={{ __html: earlyBallot }} />
      </head>
      <body>
        <Shell>{children}</Shell>
        <Analytics />
      </body>
    </html>
  );
}
