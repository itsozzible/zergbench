import 'server-only';
import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { matchCount } from '../arena/scoring.ts';
import type { BallotView, WirePick } from '../arena/wire.ts';
import {
  drawOrder,
  fastBallot,
  ipDecision,
  showsClips,
  viewOf,
  voteFlags,
  winnerOf,
  type Tally,
} from './ballot.ts';
import { statementTimeout, type Database } from './db/client.ts';
import { ballotMatches, ballots, votes } from './db/schema.ts';
import { flags, limits } from './limits.ts';
import { benchmark } from './run.ts';

const currentRun = () => and(eq(ballots.runId, benchmark.id), eq(ballots.runVersion, benchmark.version));

export async function loadViewByToken(db: Database, tokenHash: Buffer): Promise<BallotView | null> {
  const rows = await db
    .select({
      match: ballotMatches.match,
      swapped: ballotMatches.swapped,
      pick: votes.pick,
      verified: sql<boolean>`${ballots.verifiedAt} is not null`,
    })
    .from(ballots)
    .innerJoin(ballotMatches, eq(ballotMatches.ballotId, ballots.id))
    .leftJoin(votes, and(eq(votes.ballotId, ballotMatches.ballotId), eq(votes.match, ballotMatches.match)))
    .where(and(eq(ballots.tokenHash, tokenHash), currentRun()));
  // A ballot is created with its matches, so no rows means no ballot.
  return rows[0] ? viewOf(rows, rows[0].verified) : null;
}

export async function loadView(db: Pick<Database, 'select'>, ballotId: string): Promise<BallotView> {
  const rows = await db
    .select({
      match: ballotMatches.match,
      swapped: ballotMatches.swapped,
      pick: votes.pick,
      verified: sql<boolean>`${ballots.verifiedAt} is not null`,
    })
    .from(ballotMatches)
    .innerJoin(ballots, eq(ballots.id, ballotMatches.ballotId))
    .leftJoin(votes, and(eq(votes.ballotId, ballotMatches.ballotId), eq(votes.match, ballotMatches.match)))
    .where(eq(ballotMatches.ballotId, ballotId));
  return viewOf(rows, rows[0]?.verified ?? false);
}

export async function verifyBallotByToken(db: Database, tokenHash: Buffer): Promise<BallotView | null> {
  await db
    .update(ballots)
    .set({ verifiedAt: sql`clock_timestamp()` })
    .where(and(eq(ballots.tokenHash, tokenHash), currentRun(), isNull(ballots.verifiedAt)));
  return loadViewByToken(db, tokenHash);
}

export async function createBallot(
  db: Database,
  { tokenHash, ipHash }: { tokenHash: Buffer; ipHash: Buffer | null },
): Promise<BallotView | null> {
  const order = drawOrder();
  return db.transaction(async (tx) => {
    let recent = 0;
    if (ipHash) {
      // Lock per IP before counting so concurrent creations cannot bypass the cap.
      await Promise.all([
        tx.execute(statementTimeout),
        tx.execute(sql`select pg_advisory_xact_lock(${ipHash.readBigInt64BE(0).toString()}::bigint)`),
      ]);
      const since = new Date(Date.now() - limits.ipWindowMs);
      const [row] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(ballots)
        .where(and(eq(ballots.ipHash, ipHash), gte(ballots.createdAt, since)));
      recent = row?.count ?? 0;
    } else {
      await tx.execute(statementTimeout);
    }
    const decision = ipDecision(recent);
    if (decision === 'reject') return null;
    const matchValues = sql.join(
      order.map((swapped, i) => sql`(${i + 1}::smallint, ${swapped}::boolean)`),
      sql`, `,
    );
    const ballotFlags = decision === 'flag' ? sql`array[${flags.ipSoftCap}]::text[]` : sql`'{}'::text[]`;
    await tx.execute(sql`
      with b as (
        insert into ${ballots} (token_hash, ip_hash, run_id, run_version, flags)
        values (${tokenHash}, ${ipHash}, ${benchmark.id}, ${benchmark.version}, ${ballotFlags})
        returning id
      )
      insert into ${ballotMatches} (ballot_id, match, swapped)
      select b.id, v.match, v.swapped
      from b
      cross join (values ${matchValues}) as v(match, swapped)`);
    return viewOf(
      order.map((swapped, i) => ({ match: i + 1, swapped, pick: null })),
      false,
    );
  });
}

export interface CastVote {
  match: number;
  pick: WirePick;
  clips: [string, string];
  watched?: [number, number] | undefined;
}

export type VoteOutcome = 'created' | 'repeated' | 'conflict' | 'stale' | 'unverified';

export type VoteResult =
  | { outcome: 'unverified'; ballot: null }
  | { outcome: Exclude<VoteOutcome, 'unverified'>; ballot: BallotView };

interface MatchRow {
  match: number;
  swapped: boolean;
  pick: WirePick | null;
}

interface StateRow extends Record<string, unknown> {
  flags: string[];
  fast_votes: number;
  elapsed: string;
  rows: MatchRow[];
}

export async function castVoteByToken(
  db: Database,
  tokenHash: Buffer,
  vote: CastVote,
): Promise<VoteResult | null> {
  return db.transaction(async (tx) => {
    // Read votes in a separate statement because the lock query takes its snapshot before waiting.
    const [, locked] = await Promise.all([
      tx.execute(statementTimeout),
      tx.execute<{ id: string; verified: boolean }>(sql`
        select id, verified_at is not null as verified from ${ballots}
        where token_hash = ${tokenHash}
          and run_id = ${benchmark.id}
          and run_version = ${benchmark.version}
        for update`),
    ]);
    const ballotId = locked[0]?.id;
    if (!ballotId) return null;
    if (!locked[0]?.verified) return { outcome: 'unverified', ballot: null };

    const [state] = await tx.execute<StateRow>(sql`
      select b.flags,
        (select count(*)::int from ${votes} f where f.ballot_id = b.id and ${flags.fastVote} = any(f.flags)) as fast_votes,
        floor(extract(epoch from clock_timestamp() - coalesce(
          (select max(p.created_at) from ${votes} p where p.ballot_id = b.id), b.created_at)) * 1000)::bigint as elapsed,
        (select json_agg(json_build_object('match', bm.match, 'swapped', bm.swapped, 'pick', v.pick) order by bm.match)
         from ${ballotMatches} bm
         left join ${votes} v on v.ballot_id = bm.ballot_id and v.match = bm.match
         where bm.ballot_id = b.id) as rows
      from ${ballots} b
      where b.id = ${ballotId}`);
    if (!state) throw new Error(`Ballot ${ballotId} vanished`);
    const rows = state.rows;
    const target = rows.find((r) => r.match === vote.match);
    if (!target) throw new Error(`Ballot ${ballotId} has no match ${vote.match}`);
    if (!showsClips(vote.match, target.swapped, vote.clips))
      return { outcome: 'stale', ballot: viewOf(rows, true) };
    if (target.pick !== null)
      return { outcome: target.pick === vote.pick ? 'repeated' : 'conflict', ballot: viewOf(rows, true) };

    const voted = rows.filter((r) => r.pick !== null).map((r) => r.match);
    const elapsedMs = Math.min(Math.max(Number(state.elapsed), 0), 2 ** 31 - 1);
    const voteFlagList = voteFlags(elapsedMs, vote.match, voted);
    const clamp = (ms: number | undefined) =>
      ms === undefined ? null : Math.min(Math.round(ms), limits.maxWatchMs);
    const watchedA = clamp(vote.watched?.[0]);
    const watchedB = clamp(vote.watched?.[1]);
    const winner = winnerOf(vote.pick, target.swapped);

    const complete = voted.length + 1 === matchCount;
    const fast = state.fast_votes + voteFlagList.length;
    const flagBallot = fastBallot(fast) && !state.flags.includes(flags.fastBallot);

    let inserted: { pick: WirePick }[];
    if (complete || flagBallot) {
      const voteFlagsSql = voteFlagList.length
        ? sql`array[${sql.join(
            voteFlagList.map((f) => sql`${f}`),
            sql`, `,
          )}]::text[]`
        : sql`'{}'::text[]`;
      const updates = [
        ...(complete ? [sql`completed_at = clock_timestamp()`] : []),
        ...(flagBallot ? [sql`flags = array_append(flags, ${flags.fastBallot})`] : []),
      ];
      inserted = await tx.execute<{ pick: WirePick }>(sql`
        with ins as (
          insert into ${votes} (ballot_id, match, swapped, pick, winner, created_at, elapsed_ms, watched_a_ms, watched_b_ms, flags)
          values (${ballotId}, ${vote.match}, ${target.swapped}, ${vote.pick}, ${winner}, clock_timestamp(), ${elapsedMs}, ${watchedA}, ${watchedB}, ${voteFlagsSql})
          on conflict do nothing
          returning pick
        ), upd as (
          update ${ballots}
          set ${sql.join(updates, sql`, `)}
          where id = ${ballotId} and exists (select 1 from ins)
        )
        select pick from ins`);
    } else {
      inserted = await tx
        .insert(votes)
        .values({
          ballotId,
          match: vote.match,
          swapped: target.swapped,
          pick: vote.pick,
          winner,
          // The transaction may have started before the previous vote committed.
          createdAt: sql`clock_timestamp()`,
          elapsedMs,
          watchedAMs: watchedA,
          watchedBMs: watchedB,
          flags: voteFlagList,
        })
        .onConflictDoNothing()
        .returning({ pick: votes.pick });
    }

    if (!inserted.length) {
      // Unreachable while the lock is held; kept so a race can never become a 500.
      const ballot = await loadView(tx, ballotId);
      const stored = ballot.matches.find((m) => m.match === vote.match)?.pick;
      return { outcome: stored === vote.pick ? 'repeated' : 'conflict', ballot };
    }

    const updated = rows.map((r) => (r.match === vote.match ? { ...r, pick: vote.pick } : r));
    return { outcome: 'created', ballot: viewOf(updated, true) };
  });
}

export async function loadTallies(db: Database): Promise<{ tallies: Tally[]; ballots: number }> {
  const clean = and(currentRun(), eq(ballots.flagged, false), eq(votes.flagged, false));
  const [tallies, [counted]] = await Promise.all([
    db
      .select({ match: votes.match, winner: votes.winner, votes: sql<number>`count(*)::int` })
      .from(votes)
      .innerJoin(ballots, eq(ballots.id, votes.ballotId))
      .where(clean)
      .groupBy(votes.match, votes.winner),
    db
      .select({ ballots: sql<number>`count(*)::int` })
      .from(ballots)
      .where(
        and(
          currentRun(),
          eq(ballots.flagged, false),
          sql`exists (select 1 from ${votes} where ${votes.ballotId} = ${ballots.id} and ${votes.flagged} = false)`,
        ),
      ),
  ]);
  return {
    tallies: tallies.map((t) => ({ ...t, winner: t.winner === 0 || t.winner === 1 ? t.winner : null })),
    ballots: counted?.ballots ?? 0,
  };
}
