import type { Pick, Vote } from './scoring';

export type WirePick = 'A' | 'B' | 'both_mid';

export interface MatchView {
  match: number;
  clips: [string, string];
  pick: WirePick | null;
}

export interface Reveal {
  run: string;
  version: string;
  votes: Vote[];
}

export interface BallotView {
  run: string;
  matches: MatchView[];
  verified: boolean;
  reveal: Reveal | null;
}

export interface VoteRequest {
  match: number;
  pick: WirePick;
  /** The clip ids shown as A and B, so a vote never lands on an order it was not cast on. */
  clips: [string, string];
  /** Milliseconds the browser played the displayed clips A and B. */
  watched?: [number, number];
}

export interface ApiError {
  error:
    | 'bad_request'
    | 'forbidden'
    | 'not_found'
    | 'no_ballot'
    | 'conflict'
    | 'stale'
    | 'unverified'
    | 'rate_limited'
    | 'unavailable';
  ballot?: BallotView;
}

export const wirePicks: readonly WirePick[] = ['A', 'B', 'both_mid'];
export const toWire = (pick: Pick): WirePick => wirePicks[pick] ?? 'both_mid';
export const fromWire = (pick: WirePick): Pick => (pick === 'A' ? 0 : pick === 'B' ? 1 : 2);
