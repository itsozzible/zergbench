import localFont from 'next/font/local';

export const space = localFont({
  src: './fonts/space-grotesk-latin-wght-normal.woff2',
  weight: '300 700',
  variable: '--font-space',
});

export const mono = localFont({
  src: './fonts/ibm-plex-mono-latin-400-normal.woff2',
  weight: '400',
  variable: '--font-mono',
  // A metric-adjusted Arial fallback would intercept arrows missing from the Latin subset.
  adjustFontFallback: false,
});

export const orbit = localFont({
  src: './fonts/orbitron-latin-wght-normal.woff2',
  weight: '400 900',
  variable: '--font-orbit',
  preload: false,
  display: 'block',
  adjustFontFallback: false,
});
