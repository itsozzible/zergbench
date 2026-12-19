import type { MetadataRoute } from 'next';
import { matchHref, schedule } from '@/arena/scoring';
import { siteUrl } from '@/lib/site';

export default function sitemap(): MetadataRoute.Sitemap {
  const paths = ['/', '/leaderboard', '/methodology', ...schedule.map(({ id }) => matchHref(id))];
  return paths.map((path) => ({ url: siteUrl + path }));
}
