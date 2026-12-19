import type { NextConfig } from 'next';
import { readEnv } from './src/server/env.ts';
import { publicRunOf, readManifest } from './src/server/manifest.ts';

// The public Turnstile key is inlined at build time.
if (process.env.VERCEL) readEnv({ ...process.env, NODE_ENV: 'production' });

const config: NextConfig = {
  env: { RUN_PUBLIC: JSON.stringify(publicRunOf(readManifest().manifest)) },
  reactStrictMode: true,
  poweredByHeader: false,
  // The dev badge would sit over the arena's bottom-left controls.
  devIndicators: false,
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    inlineCss: true,
  },
  // Long-lived caching assumes clips and posters are never replaced under the same ID.
  headers: () =>
    Promise.resolve([
      { source: '/media/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=604800' }] },
      {
        source: '/:directory(logos|marks)/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }],
      },
    ]),
};

export default config;
