import { registry, type Model } from './models.ts';

export type { Model };

export interface PublicRun {
  id: string;
  seconds: number;
  description: string;
  prompts: readonly Prompt[];
  models: readonly string[];
}
export interface Prompt {
  name: string;
  text: string;
}

const built = process.env.RUN_PUBLIC;
if (!built) throw new Error('RUN_PUBLIC is not set. next.config.ts and tests/setup.ts set it.');
export const run = JSON.parse(built) as PublicRun;
export const prompts = run.prompts;

export interface Edit {
  clip: string;
  model: string;
}
export interface Slot {
  id: number;
  prompt: number;
  subject: string;
  text: string;
  /** Indexes into the prompt's edits, in the run manifest's order. */
  edits: readonly [number, number];
}
/** 0 and 1 are the displayed sides A and B; 2 is Both mid. */
export type Pick = 0 | 1 | 2;
export interface Vote {
  match: number;
  subject: string;
  A: Edit;
  B: Edit;
  pick: 'A' | 'B' | 'Both mid';
}
export interface Row extends Model {
  wins: number;
  matches: number;
}
export interface Rate {
  id: string;
  winRate: number | null;
}

export type PublicBoard =
  | { ranked: false }
  | {
      ranked: true;
      votes: number;
      rows: Rate[];
    };

export const letter = (i: number): 'A' | 'B' => (i ? 'B' : 'A');

export const models: readonly Model[] = registry.filter(({ id }) => run.models.includes(id));

// The circle method pairs each edit at most once per round.
export function pairings(n: number): [number, number][] {
  const seats = Array.from({ length: n + (n % 2) }, (_, i) => i);
  const pairs: [number, number][] = [];
  for (let round = 0; round < seats.length - 1; round++) {
    for (let i = 0; i < seats.length / 2; i++) {
      const a = seats[i] ?? 0;
      const b = seats[seats.length - 1 - i] ?? 0;
      // With an odd number of edits the extra seat is a bye.
      if (a < n && b < n) pairs.push([Math.min(a, b), Math.max(a, b)]);
    }
    seats.splice(1, 0, seats.pop() ?? 0);
  }
  return pairs;
}

export function scheduleOf(of: readonly Prompt[], edits: number): Slot[] {
  return pairings(edits).flatMap((pair, round) =>
    of.map(({ name, text }, prompt) => ({
      id: round * of.length + prompt,
      prompt,
      subject: name,
      text,
      edits: pair,
    })),
  );
}

export const schedule: readonly Slot[] = scheduleOf(prompts, models.length);

export const matchCount = schedule.length;
export const matchesPerModel = prompts.length * (models.length - 1);

export const winRate = ({ wins, matches }: { wins: number; matches: number }): number | null =>
  matches ? Math.round((100 * wins) / matches) : null;

export const matchHref = (id: number): string => `/match/${id + 1}`;

export function resultsFor(votes: readonly Vote[]): { complete: boolean; rows: Row[] } {
  const rows: Row[] = models.map((model) => ({ ...model, wins: 0, matches: 0 }));
  for (const { A, B, pick } of votes) {
    for (const [side, edit] of [A, B].entries()) {
      const row = rows.find((model) => model.id === edit.model);
      if (!row) throw new Error(`Unknown model ${edit.model}`);
      row.matches++;
      if (pick === letter(side)) row.wins++;
    }
  }
  const complete = new Set(votes.map((vote) => vote.match)).size === matchCount;
  if (complete) rows.sort((a, b) => b.wins - a.wins);
  return { complete, rows };
}
