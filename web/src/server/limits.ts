export const limits = {
  ipSoftCap: 20,
  ipHardCap: 300,
  ipWindowMs: 24 * 60 * 60 * 1000,
  minVoteIntervalMs: 3000,
  // Both clips may have been watched in earlier matches, so allow faster votes.
  minRepeatVoteIntervalMs: 250,
  fastVotesPerBallot: 3,
  maxWatchMs: 60 * 60 * 1000,
  maxBodyBytes: 4096,
  lowSampleVotes: 10,
  publicVoteStep: 10,
  ballotCookieMaxAge: 180 * 24 * 60 * 60,
} as const;

export type Limits = typeof limits;

export const flags = {
  ipSoftCap: 'ip_soft_cap',
  fastBallot: 'fast_votes',
  fastVote: 'fast',
} as const;
