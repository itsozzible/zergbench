export const siteName = 'ZergBench';

export const siteDescription =
  'Watch two video edits of the same prompt, compare their timing and sound, and vote for the stronger cut.';

const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;

export const siteUrl = (
  process.env.SITE_URL || (vercel ? `https://${vercel}` : 'http://127.0.0.1:4173')
).replace(/\/+$/, '');
