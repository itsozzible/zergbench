import 'server-only';
import { standingsOf, type Standings } from './ballot.ts';
import { loadTallies } from './ballots.ts';
import { database } from './db/client.ts';
import { building } from './env.ts';

export interface GlobalStandings extends Standings {
  /** Ballots with at least one clean vote. */
  ballots: number;
}

// Throw during production revalidation so Next.js keeps serving the last good page.
export async function globalStandings(): Promise<GlobalStandings | null> {
  try {
    const { tallies, ballots } = await loadTallies(database());
    return { ...standingsOf(tallies), ballots };
  } catch (error) {
    if (!building() && process.env.NODE_ENV === 'production') throw error;
    console.warn(`Leaderboard without results: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}
