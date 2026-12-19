import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { wirePicks, type WirePick } from '../../src/arena/wire.ts';
import { publicBoard } from '../../src/server/ballot.ts';
import { closeDatabase } from '../../src/server/db/client.ts';
import { limits } from '../../src/server/limits.ts';
import { benchmark } from '../../src/server/run.ts';
import { globalStandings } from '../../src/server/standings.ts';
import { Browser, wait as waitFor } from './browser.ts';
import { freshDatabase, type TestDatabase } from './database.ts';

let db: TestDatabase;
before(async () => {
  db = await freshDatabase();
});
after(async () => {
  await closeDatabase();
  await db.drop();
});

const wait = (seconds: number) => waitFor(db, seconds);

interface Expected {
  wins: number;
  matches: number;
}

test('the leaderboard counts exactly what the reveals showed, and nothing of other runs or flagged ballots', async () => {
  const expected = new Map<string, Expected>();
  const entry = (model: string): Expected => {
    let found = expected.get(model);
    if (!found) {
      found = { wins: 0, matches: 0 };
      expected.set(model, found);
    }
    return found;
  };
  let seed = 7;
  const nextPick = (): WirePick => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return wirePicks[seed % 3] ?? 'A';
  };

  const voters = 30;
  let total = 0;
  for (let i = 0; i < voters; i++) {
    const browser = new Browser();
    await browser.start();
    const sent: WirePick[] = [];
    for (let match = 1; match <= 12; match++) {
      await wait(10);
      const pick = nextPick();
      sent.push(pick);
      assert.equal((await browser.vote(match, pick)).status, 200);
    }
    const reveal = browser.view?.reveal;
    assert.ok(reveal);
    for (const vote of reveal.votes) {
      // Derive expected wins from the reveal independently of the stored winner.
      const pick = sent[vote.match - 1];
      assert.equal(vote.pick, pick === 'both_mid' ? 'Both mid' : pick);
      total++;
      for (const side of [vote.A, vote.B]) entry(side.model).matches++;
      const winner = pick === 'A' ? vote.A : pick === 'B' ? vote.B : null;
      if (winner) entry(winner.model).wins++;
    }
  }
  const [orders] =
    await db.sql`select count(*) filter (where swapped)::int as swapped, count(*)::int as n from ballot_matches`;
  assert.ok(Number(orders?.swapped) > 0 && Number(orders?.swapped) < Number(orders?.n));

  const [old] = await db.sql<{ id: string }[]>`insert into ballots (token_hash, run_id, run_version)
    values (sha256('older'::bytea), ${benchmark.id}, 'older') returning id`;
  await db.sql`insert into ballot_matches (ballot_id, match, swapped)
    select ${old?.id ?? ''}, g, false from generate_series(1, 12) g`;
  await db.sql`insert into votes (ballot_id, match, swapped, pick, winner, elapsed_ms)
    select ${old?.id ?? ''}, g, false, 'A', 0, 9000 from generate_series(1, 12) g`;
  const fast = new Browser();
  await fast.start();
  for (let match = 1; match <= 12; match++) await fast.vote(match, 'A');
  const [flagged] = await db.sql`select count(*)::int as n from ballots where flagged`;
  assert.equal(flagged?.n, 1);

  const standings = await globalStandings();
  assert.ok(standings);
  assert.equal(standings.votes, total);
  assert.equal(standings.ballots, voters);
  for (const row of standings.rows) {
    const want = entry(row.id);
    assert.deepEqual({ wins: row.wins, matches: row.matches }, want, row.id);
  }
});

test('below the threshold one more vote changes nothing the public board shows', async () => {
  await db.sql`truncate ballots cascade`;
  const browser = new Browser();
  await browser.start();
  await wait(10);
  const before = await globalStandings();
  assert.ok(before);
  await browser.vote(1, 'A');
  const after = await globalStandings();
  assert.ok(after);
  assert.equal(after.votes, before.votes + 1);
  assert.ok(after.votes < limits.lowSampleVotes);
  assert.deepEqual(publicBoard(after), publicBoard(before));
  assert.deepEqual(publicBoard(after), { ranked: false });
});
