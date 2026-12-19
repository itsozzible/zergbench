import type { Metadata } from 'next';
import { Leaderboard } from '@/arena/leaderboard';
import { matchCount, models } from '@/arena/scoring';
import { count } from '@/lib/format';
import { publicBoard } from '@/server/ballot';
import { globalStandings } from '@/server/standings';

export const metadata: Metadata = {
  title: 'Leaderboard',
  description: `How the ${count(models.length)} models rank across every blind vote, and your own ranking once you have voted on all ${count(matchCount)} matchups.`,
  alternates: { canonical: '/leaderboard' },
};

export const revalidate = 600;

export default async function LeaderboardPage() {
  const standings = await globalStandings();
  return <Leaderboard board={standings && publicBoard(standings)} />;
}
