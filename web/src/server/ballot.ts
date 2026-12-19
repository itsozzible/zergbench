import 'server-only';
import { randomBytes } from 'node:crypto';
import { matchCount, models, winRate, type PublicBoard, type Vote } from '../arena/scoring.ts';
import type { BallotView, WirePick } from '../arena/wire.ts';
import { flags, limits, type Limits } from './limits.ts';
import { benchmark, pairs, type Pair } from './run.ts';

export function drawOrder(bytes: Uint8Array = randomBytes(Math.ceil(matchCount / 8))): boolean[] {
  if (bytes.length * 8 < matchCount) throw new Error('Not enough random bytes');
  return Array.from({ length: matchCount }, (_, i) => ((bytes[i >> 3] ?? 0) & (1 << (i & 7))) !== 0);
}

const pairOf = (match: number): Pair => {
  const pair = pairs[match - 1];
  if (!pair) throw new Error(`No match ${match}`);
  return pair;
};

export function displayed(match: number, swapped: boolean): readonly [Pair['clips'][0], Pair['clips'][1]] {
  const { clips } = pairOf(match);
  return swapped ? [clips[1], clips[0]] : clips;
}

export function winnerOf(pick: WirePick, swapped: boolean): 0 | 1 | null {
  if (pick === 'both_mid') return null;
  return (pick === 'A') === !swapped ? 0 : 1;
}

export interface StoredMatch {
  match: number;
  swapped: boolean;
  pick: WirePick | null;
}

export function viewOf(stored: readonly StoredMatch[], verified: boolean): BallotView {
  const sorted = [...stored].sort((a, b) => a.match - b.match);
  const matches = sorted.map(({ match, swapped, pick }) => {
    const [A, B] = displayed(match, swapped);
    return { match, clips: [A.clip, B.clip] as [string, string], pick };
  });
  const complete = sorted.length === matchCount && sorted.every(({ pick }) => pick !== null);
  if (!complete) return { run: benchmark.id, matches, verified, reveal: null };
  const votes: Vote[] = sorted.map(({ match, swapped, pick }) => {
    const [A, B] = displayed(match, swapped);
    return {
      match,
      subject: pairOf(match).subject,
      A: { ...A },
      B: { ...B },
      pick: pick === 'A' || pick === 'B' ? pick : 'Both mid',
    };
  });
  return {
    run: benchmark.id,
    matches,
    verified,
    reveal: { run: benchmark.id, version: benchmark.version, votes },
  };
}

export function voteFlags(
  elapsedMs: number,
  match: number,
  voted: readonly number[],
  rules: Limits = limits,
): string[] {
  const seen = new Set(voted.flatMap((m) => pairOf(m).clips.map((edit) => edit.clip)));
  const familiar = pairOf(match).clips.every((edit) => seen.has(edit.clip));
  const minimum = familiar ? rules.minRepeatVoteIntervalMs : rules.minVoteIntervalMs;
  return elapsedMs < minimum ? [flags.fastVote] : [];
}

export const showsClips = (match: number, swapped: boolean, clips: readonly [string, string]): boolean => {
  const [A, B] = displayed(match, swapped);
  return A.clip === clips[0] && B.clip === clips[1];
};

export const fastBallot = (fastVotes: number, rules: Limits = limits): boolean =>
  fastVotes >= rules.fastVotesPerBallot;

export function ipDecision(recent: number, rules: Limits = limits): 'reject' | 'flag' | 'accept' {
  if (recent >= rules.ipHardCap) return 'reject';
  if (recent >= rules.ipSoftCap) return 'flag';
  return 'accept';
}

export interface Tally {
  match: number;
  winner: 0 | 1 | null;
  votes: number;
}

export interface Standing {
  id: string;
  wins: number;
  matches: number;
}

export interface Standings {
  rows: Standing[];
  votes: number;
}

export function standingsOf(tallies: readonly Tally[]): Standings {
  const rows: Standing[] = models.map(({ id }) => ({ id, wins: 0, matches: 0 }));
  const row = (model: string) => {
    const found = rows.find(({ id }) => id === model);
    if (!found) throw new Error(`Unknown model ${model}`);
    return found;
  };
  let total = 0;
  for (const { match, winner, votes } of tallies) {
    const { clips } = pairOf(match);
    total += votes;
    for (const edit of clips) row(edit.model).matches += votes;
    if (winner !== null) row(clips[winner].model).wins += votes;
  }
  const rate = (r: Standing) => (r.matches ? r.wins / r.matches : -1);
  rows.sort((a, b) => rate(b) - rate(a) || b.matches - a.matches);
  return { rows, votes: total };
}

// Differences between exact snapshots could reveal which model made a clip.
export function publicBoard(standings: Standings, rules: Limits = limits): PublicBoard {
  if (standings.votes < rules.lowSampleVotes) return { ranked: false };
  return {
    ranked: true,
    votes: Math.floor(standings.votes / rules.publicVoteStep) * rules.publicVoteStep,
    rows: standings.rows.map((row) => ({ id: row.id, winRate: winRate(row) })),
  };
}
