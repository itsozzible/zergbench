// drizzle-kit loads this outside Next.js, so server-only cannot be imported.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

export const votePick = pgEnum('vote_pick', ['A', 'B', 'both_mid']);

export const ballots = pgTable(
  'ballots',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: bytea('token_hash').notNull().unique(),
    runId: text('run_id').notNull(),
    runVersion: text('run_version').notNull(),
    ipHash: bytea('ip_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    flagged: boolean('flagged')
      .notNull()
      .generatedAlwaysAs(sql`cardinality(flags) > 0`),
  },
  (t) => [
    check('ballots_token_hash_length', sql`octet_length(${t.tokenHash}) = 32`),
    check('ballots_ip_hash_length', sql`${t.ipHash} is null or octet_length(${t.ipHash}) = 32`),
    check(
      'ballots_completed_after_created',
      sql`${t.completedAt} is null or ${t.completedAt} >= ${t.createdAt}`,
    ),
    index('ballots_ip_hash_created_at_idx').on(t.ipHash, t.createdAt),
    index('ballots_run_clean_idx')
      .on(t.runId, t.runVersion)
      .where(sql`not ${t.flagged}`),
  ],
);

export const ballotMatches = pgTable(
  'ballot_matches',
  {
    ballotId: uuid('ballot_id')
      .notNull()
      .references(() => ballots.id, { onDelete: 'cascade' }),
    match: smallint('match').notNull(),
    /** True when A shows the scheduled second clip. */
    swapped: boolean('swapped').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ballotId, t.match] }),
    unique('ballot_matches_order_key').on(t.ballotId, t.match, t.swapped),
    check('ballot_matches_match_range', sql`${t.match} >= 1`),
  ],
);

export const votes = pgTable(
  'votes',
  {
    ballotId: uuid('ballot_id').notNull(),
    match: smallint('match').notNull(),
    swapped: boolean('swapped').notNull(),
    pick: votePick('pick').notNull(),
    /** The scheduled clip that won, 0 or 1; null for Both mid. Derived from pick and swapped. */
    winner: smallint('winner'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Server time since the ballot's previous vote, or since it was issued for the first. */
    elapsedMs: integer('elapsed_ms').notNull(),
    /** Client-reported playback of the displayed clips A and B. Untrusted context only. */
    watchedAMs: integer('watched_a_ms'),
    watchedBMs: integer('watched_b_ms'),
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    flagged: boolean('flagged')
      .notNull()
      .generatedAlwaysAs(sql`cardinality(flags) > 0`),
  },
  (t) => [
    primaryKey({ columns: [t.ballotId, t.match] }),
    foreignKey({
      name: 'votes_ballot_match_order_fkey',
      columns: [t.ballotId, t.match, t.swapped],
      foreignColumns: [ballotMatches.ballotId, ballotMatches.match, ballotMatches.swapped],
    }).onDelete('cascade'),
    check(
      'votes_winner_matches_pick',
      sql`${t.winner} is not distinct from (case ${t.pick}
        when 'A' then (case when ${t.swapped} then 1 else 0 end)
        when 'B' then (case when ${t.swapped} then 0 else 1 end)
      end)`,
    ),
    check('votes_elapsed_nonnegative', sql`${t.elapsedMs} >= 0`),
    check('votes_watched_a_range', sql`${t.watchedAMs} is null or ${t.watchedAMs} between 0 and 3600000`),
    check('votes_watched_b_range', sql`${t.watchedBMs} is null or ${t.watchedBMs} between 0 and 3600000`),
  ],
);
