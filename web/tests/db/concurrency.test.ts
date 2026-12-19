import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import type { WirePick } from '../../src/arena/wire.ts';
import { closeDatabase, database } from '../../src/server/db/client.ts';
import { env } from '../../src/server/env.ts';
import { hashIp } from '../../src/server/ip.ts';
import { flags, limits } from '../../src/server/limits.ts';
import { benchmark } from '../../src/server/run.ts';
import { Browser, count as countRows, wait as waitFor } from './browser.ts';
import { freshDatabase, type TestDatabase } from './database.ts';

let db: TestDatabase;
before(async () => {
  db = await freshDatabase();
  // Open every connection of the app's pool, so later requests do not queue behind connects.
  await Promise.all(Array.from({ length: 8 }, () => database().execute('select pg_sleep(0.05)')));
});
after(async () => {
  await closeDatabase();
  await db.drop();
});
beforeEach(async () => {
  await db.sql`truncate ballots cascade`;
});

const wait = (seconds: number) => waitFor(db, seconds);
const count = (table: 'ballots' | 'ballot_matches' | 'votes') => countRows(db, table);

async function quietly<T>(run: () => Promise<T>): Promise<{ result: T; logged: unknown[] }> {
  const logged: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => logged.push(args);
  try {
    return { result: await run(), logged };
  } finally {
    console.error = original;
  }
}

test('racing votes on one match store one vote and answer 200 or 409, never 500', async () => {
  const browser = new Browser();
  await browser.start();
  const sent: WirePick[] = ['B', 'A', 'B', 'both_mid', 'A', 'B'];
  for (const match of [1, 2, 3, 4, 5, 6]) {
    await wait(10);
    const { result: answers, logged } = await quietly(() =>
      Promise.all(sent.map((p) => browser.vote(match, p))),
    );
    assert.deepEqual(logged, [], `match ${match}`);
    const [row] = await db.sql`select pick from votes where match = ${match}`;
    assert.ok(row, `match ${match}`);
    for (const [i, answer] of answers.entries()) {
      assert.equal(answer.status, sent[i] === row.pick ? 200 : 409, `match ${match}, request ${String(i)}`);
    }
  }
  assert.equal(await count('votes'), 6);
});

test('votes on different matches sent together are timed one after another', async () => {
  const browser = new Browser();
  await browser.start();
  await wait(30);
  const { result: answers, logged } = await quietly(() =>
    Promise.all([1, 2, 3, 4, 5].map((match) => browser.vote(match, 'A'))),
  );
  assert.deepEqual(logged, []);
  assert.ok(answers.every((a) => a.status === 200));
  const rows = await db.sql`select elapsed_ms, flags from votes order by created_at`;
  assert.equal(rows.length, 5);
  assert.ok(Number(rows[0]?.elapsed_ms) >= 30_000);
  assert.deepEqual(rows[0]?.flags, []);
  for (const row of rows.slice(1)) {
    assert.ok(Number(row.elapsed_ms) < 1000, String(row.elapsed_ms));
    assert.deepEqual(row.flags, [flags.fastVote]);
  }
  const [ballot] = await db.sql`select flags from ballots`;
  assert.deepEqual(ballot?.flags, [flags.fastBallot]);
});

test('twelve votes sent together complete the ballot, and its reveal comes only with all twelve', async () => {
  const browser = new Browser();
  await browser.start();
  await wait(30);
  const { result: answers, logged } = await quietly(() =>
    Promise.all(Array.from({ length: 12 }, (_, i) => browser.vote(i + 1, 'B'))),
  );
  assert.deepEqual(logged, []);
  assert.ok(answers.every((a) => a.status === 200));
  const withReveal = answers.filter((a) => a.body.ballot?.reveal);
  assert.equal(withReveal.length, 1);
  assert.equal(withReveal[0]?.body.ballot?.matches.filter((m) => m.pick !== null).length, 12);
  const [ballot] = await db.sql`select completed_at from ballots`;
  assert.ok(ballot?.completed_at);
  const reread = await browser.read();
  assert.ok(reread.body.ballot?.reveal);
});

test('two tabs that start ballots together get two, and a vote from the outdated one is refused', async () => {
  const first = new Browser();
  const second = new Browser();
  const [one, two] = await Promise.all([first.start(), second.start()]);
  assert.equal(one.status, 201);
  assert.equal(two.status, 201);
  assert.equal(await count('ballots'), 2);
  // The browser keeps the cookie that arrived last; the first tab still shows its own ballot.
  first.cookie = second.cookie;
  const match = one.body.ballot?.matches.find((m, i) => m.clips[0] !== two.body.ballot?.matches[i]?.clips[0]);
  if (!match) return; // both ballots drew the same order (1 in 4096): nothing to tell apart
  await wait(30);
  const answer = await first.vote(match.match, 'A', { clips: match.clips });
  assert.equal(answer.status, 409);
  assert.equal(answer.body.error, 'stale');
  assert.deepEqual(answer.body.ballot, { ...two.body.ballot, verified: true });
  assert.equal(await count('votes'), 0);
});

test('ballots started together from one IP never pass the hard cap', async () => {
  process.env.VERCEL = '1';
  try {
    const ip = '198.51.100.23';
    const hash = hashIp(ip, env().ipHashSecret);
    await db.sql`insert into ballots (token_hash, run_id, run_version, ip_hash)
      select sha256(gen_random_uuid()::text::bytea), ${benchmark.id}, ${benchmark.version}, ${hash}
      from generate_series(1, ${limits.ipHardCap - 1})`;
    const { result: answers, logged } = await quietly(() =>
      Promise.all(Array.from({ length: 20 }, () => new Browser(ip).start())),
    );
    assert.deepEqual(logged, []);
    assert.deepEqual(answers.map((a) => a.status).sort(), [201, ...Array.from({ length: 19 }, () => 429)]);
    const [stored] = await db.sql`select count(*)::int as n from ballots where ip_hash = ${hash}`;
    assert.equal(stored?.n, limits.ipHardCap);

    await db.sql`truncate ballots cascade`;
    await db.sql`insert into ballots (token_hash, run_id, run_version, ip_hash)
      select sha256(gen_random_uuid()::text::bytea), ${benchmark.id}, ${benchmark.version}, ${hash}
      from generate_series(1, ${limits.ipSoftCap - 2})`;
    await Promise.all(Array.from({ length: 6 }, () => new Browser(ip).start()));
    const rows = await db.sql`select flags from ballots where cardinality(flags) > 0`;
    assert.equal(rows.length, 4);
    assert.ok(rows.every((r) => (r.flags as string[]).includes(flags.ipSoftCap)));
  } finally {
    delete process.env.VERCEL;
  }
});
