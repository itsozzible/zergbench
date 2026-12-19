import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { models } from '../../src/arena/scoring.ts';
import type { WirePick } from '../../src/arena/wire.ts';
import { displayed } from '../../src/server/ballot.ts';
import { closeDatabase } from '../../src/server/db/client.ts';
import { env } from '../../src/server/env.ts';
import { postBallot, postVote } from '../../src/server/handlers.ts';
import { hashIp } from '../../src/server/ip.ts';
import { flags, limits } from '../../src/server/limits.ts';
import { benchmark } from '../../src/server/run.ts';
import { hashToken, newToken } from '../../src/server/session.ts';
import { globalStandings } from '../../src/server/standings.ts';
import { Browser, count as countRows, wait as waitFor } from './browser.ts';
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
const count = (table: 'ballots' | 'ballot_matches' | 'votes') => countRows(db, table);
const modelIds = models.map((m) => m.id);
const leaks = (text: string) => modelIds.filter((id) => text.includes(id));

test('a new ballot, twelve votes and the reveal, with no model named before the end', async () => {
  const browser = new Browser();
  const first = await browser.read();
  assert.equal(first.status, 200);
  assert.equal(first.body.ballot, null);
  assert.equal(first.headers.get('cache-control'), 'private, no-store, max-age=0');

  const created = await browser.start();
  assert.equal(created.status, 201);
  assert.ok(browser.cookie?.startsWith('zergbench-ballot='));
  const setCookie = created.headers.get('set-cookie') ?? '';
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  const ballot = created.body.ballot;
  assert.ok(ballot);
  assert.equal(ballot.matches.length, 12);
  assert.equal(ballot.reveal, null);
  assert.deepEqual(leaks(created.text), []);
  assert.equal(await count('ballot_matches'), 12);

  const token = browser.cookie?.split('=')[1] ?? '';
  const [row] = await db.sql`select token_hash, ip_hash, flags from ballots`;
  assert.deepEqual(row?.token_hash, hashToken(token));
  assert.equal(row.ip_hash, null);
  assert.deepEqual(row.flags, []);

  const stored = await db.sql<
    { match: number; swapped: boolean }[]
  >`select match, swapped from ballot_matches order by match`;
  for (const { match, swapped } of stored) {
    const [A, B] = displayed(match, swapped);
    assert.deepEqual(ballot.matches[match - 1]?.clips, [A.clip, B.clip]);
  }

  const picks: WirePick[] = ['A', 'both_mid', 'B'];
  for (let match = 1; match <= 12; match++) {
    await wait(20);
    const pick = picks[match % 3] ?? 'A';
    const cast = await browser.vote(match, pick, { watched: [12_000, 9_500] });
    assert.equal(cast.status, 200, cast.text);
    assert.equal(cast.body.ballot?.matches[match - 1]?.pick, pick);
    if (match < 12) {
      assert.equal(cast.body.ballot.reveal, null);
      assert.deepEqual(leaks(cast.text), [], `model named after ${match} votes`);
      assert.deepEqual(leaks((await browser.read()).text), []);
    }
  }

  const done = await browser.read();
  const reveal = done.body.ballot?.reveal;
  assert.ok(reveal);
  assert.equal(reveal.run, benchmark.id);
  assert.equal(reveal.version, benchmark.version);
  assert.equal(reveal.votes.length, 12);
  for (const vote of reveal.votes) {
    const swapped = stored[vote.match - 1]?.swapped ?? false;
    const [A, B] = displayed(vote.match, swapped);
    assert.deepEqual([vote.A, vote.B], [A, B]);
  }

  const [ballotRow] = await db.sql`select completed_at, flags from ballots`;
  assert.ok(ballotRow?.completed_at instanceof Date);
  const votes =
    await db.sql`select pick, winner, swapped, elapsed_ms, watched_a_ms, watched_b_ms, flags from votes`;
  assert.equal(votes.length, 12);
  for (const vote of votes) {
    assert.ok(vote.elapsed_ms >= 19_000, String(vote.elapsed_ms));
    assert.equal(vote.watched_a_ms, 12_000);
    assert.equal(vote.watched_b_ms, 9_500);
    assert.deepEqual(vote.flags, []);
  }

  const again = await browser.start();
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.ballot, done.body.ballot);
  assert.equal(await count('ballots'), 1);
});

test('the first vote stands: a repeat changes nothing and a different pick is a conflict', async () => {
  const browser = new Browser();
  await browser.start();
  await wait(30);
  assert.equal((await browser.vote(3, 'A')).status, 200);
  const before = await count('votes');
  const repeat = await browser.vote(3, 'A');
  assert.equal(repeat.status, 200);
  assert.equal(repeat.body.ballot?.matches[2]?.pick, 'A');
  const conflict = await browser.vote(3, 'B');
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error, 'conflict');
  assert.equal(conflict.body.ballot?.matches[2]?.pick, 'A');
  assert.deepEqual(leaks(conflict.text), []);
  assert.equal(await count('votes'), before);
});

test('a vote counts only on the clips the browser showed, in the order it showed them', async () => {
  await db.sql`truncate ballots cascade`;
  const browser = new Browser();
  await browser.start();
  await wait(30);
  const [a, b] = browser.shown(4);
  for (const clips of [[b, a], browser.shown(5), [a, a]] as [string, string][]) {
    const answer = await browser.vote(4, 'A', { clips });
    assert.equal(answer.status, 409);
    assert.equal(answer.body.error, 'stale');
    assert.deepEqual(answer.body.ballot?.matches[3]?.clips, [a, b]);
    assert.deepEqual(leaks(answer.text), []);
  }
  assert.equal(await count('votes'), 0);
  assert.equal((await browser.vote(4, 'A', { clips: [a, b] })).status, 200);
  // Once a vote stands, a stale one is still refused as stale, not as a conflict.
  assert.equal((await browser.vote(4, 'A', { clips: [b, a] })).body.error, 'stale');
  assert.equal(await count('votes'), 1);
});

test('connection strings copied from Neon, with client-only parameters, connect', async () => {
  const original = process.env.DATABASE_URL ?? '';
  const url = new URL(original);
  url.searchParams.set('sslmode', 'disable');
  url.searchParams.set('channel_binding', 'require');
  process.env.DATABASE_URL = url.href;
  try {
    await closeDatabase();
    assert.equal((await new Browser().start()).status, 201);
  } finally {
    await closeDatabase();
    process.env.DATABASE_URL = original;
  }
});

test('a missing, tampered or foreign cookie gets no ballot and no data', async () => {
  const owner = new Browser();
  await owner.start();
  await wait(30);
  await owner.vote(1, 'A');

  const stranger = new Browser();
  assert.equal((await stranger.vote(1, 'B')).status, 404);

  const forged = new Browser();
  forged.cookie = `zergbench-ballot=${newToken()}`;
  const read = await forged.read();
  assert.equal(read.status, 200);
  assert.equal(read.body.ballot, null);
  assert.match(read.headers.get('set-cookie') ?? '', /Max-Age=0/);
  assert.equal(forged.cookie, null);
  const token = owner.cookie?.split('=')[1] ?? '';
  forged.cookie = `zergbench-ballot=${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
  const vote = await forged.vote(2, 'A');
  assert.equal(vote.status, 404);
  assert.deepEqual(vote.body, { error: 'no_ballot' });
  forged.cookie = "zergbench-ballot=' or 1=1 --";
  assert.equal((await forged.read()).body.ballot, null);

  const [row] = await db.sql`select token_hash from ballots limit 1`;
  forged.cookie = `zergbench-ballot=${(row?.token_hash as Buffer).toString('base64url').slice(0, 43)}`;
  assert.equal((await forged.read()).body.ballot, null);

  const old = newToken();
  await db.sql`insert into ballots (token_hash, run_id, run_version) values (${hashToken(old)}, ${benchmark.id}, 'older')`;
  const returning = new Browser();
  returning.cookie = `zergbench-ballot=${old}`;
  assert.equal((await returning.read()).body.ballot, null);
  const fresh = await returning.start();
  assert.equal(fresh.status, 201);
  assert.notEqual(returning.cookie, `zergbench-ballot=${old}`);
});

test('the API refuses cross-site, non-JSON, oversized and malformed requests without details', async () => {
  await db.sql`truncate ballots cascade`;
  const browser = new Browser();
  await browser.start();
  const cases: [string, Promise<{ status: number; text: string }>, number][] = [
    [
      'cross-site origin',
      browser.send(
        postVote,
        'POST',
        '/api/ballot/votes',
        { match: 1, pick: 'A' },
        { origin: 'https://evil.example' },
      ),
      403,
    ],
    [
      'cross-site fetch',
      browser.send(postBallot, 'POST', '/api/ballot', {}, { 'sec-fetch-site': 'cross-site' }),
      403,
    ],
    [
      'form body',
      browser.send(
        postVote,
        'POST',
        '/api/ballot/votes',
        { match: 1, pick: 'A' },
        { 'content-type': 'application/x-www-form-urlencoded' },
      ),
      415,
    ],
    ['match 0', browser.vote(0, 'A'), 400],
    ['match 13', browser.vote(13, 'A'), 400],
    ['bad pick', browser.vote(1, 'C' as WirePick), 400],
    ['negative watch', browser.vote(1, 'A', { watched: [-1, 0] }), 400],
    [
      'extra field',
      browser.send(postVote, 'POST', '/api/ballot/votes', { match: 1, pick: 'A', model: 'x' }),
      400,
    ],
    [
      'huge body',
      browser.send(postVote, 'POST', '/api/ballot/votes', { match: 1, pick: 'A', pad: 'x'.repeat(20_000) }),
      413,
    ],
    ['token on creation', browser.create({ turnstileToken: 'token' }), 400],
    ['token too long', browser.verify({ turnstileToken: 'x'.repeat(3000) }), 400],
    ['body too long', browser.verify({ turnstileToken: 'x'.repeat(5000) }), 413],
  ];
  for (const [name, pending, status] of cases) {
    const answer = await pending;
    assert.equal(answer.status, status, name);
    assert.match(answer.text, /^\{"error":"[a-z_]+"\}$/, name);
  }
  assert.equal(await count('votes'), 0);
});

test('fast votes and capped IPs are flagged, answered the same, and left out of the leaderboard', async () => {
  await db.sql`truncate ballots cascade`;
  const ip = '198.51.100.23';
  process.env.VERCEL = '1';
  try {
    const careful = new Browser(ip);
    await careful.start();
    for (let match = 1; match <= 12; match++) {
      await wait(15);
      await careful.vote(match, 'A');
    }
    const fast = new Browser('203.0.113.9');
    await fast.start();
    await wait(15);
    const fastAnswers = [];
    for (let match = 1; match <= 4; match++) fastAnswers.push(await fast.vote(match, 'B'));
    assert.ok(fastAnswers.every((a) => a.status === 200));

    const [fastBallot] =
      await db.sql`select b.flags, array_agg(array_to_string(v.flags, ',') order by v.match) as votes
      from ballots b join votes v on v.ballot_id = b.id where b.ip_hash = ${hashIp('203.0.113.9', env().ipHashSecret)}
      group by b.id`;
    assert.deepEqual(fastBallot?.flags, [flags.fastBallot]);
    assert.deepEqual(fastBallot.votes, ['', flags.fastVote, flags.fastVote, flags.fastVote]);

    const hash = hashIp(ip, env().ipHashSecret);
    await db.sql`insert into ballots (token_hash, run_id, run_version, ip_hash)
      select sha256(gen_random_uuid()::text::bytea), ${benchmark.id}, ${benchmark.version}, ${hash}
      from generate_series(1, ${limits.ipSoftCap})`;
    const flagged = new Browser(ip);
    const answer = await flagged.start();
    assert.equal(answer.status, 201);
    await wait(15);
    assert.equal((await flagged.vote(1, 'B')).status, 200);
    const [latest] =
      await db.sql`select flags from ballots where ip_hash = ${hash} order by created_at desc limit 1`;
    assert.deepEqual(latest?.flags, [flags.ipSoftCap]);

    const standings = await globalStandings();
    assert.ok(standings);
    assert.equal(standings.votes, 12);
    assert.equal(standings.ballots, 1);
    const careless =
      await db.sql`select count(*)::int as n from votes where flagged or ballot_id in (select id from ballots where flagged)`;
    assert.equal(careless[0]?.n, 5);
    assert.equal(
      standings.rows.reduce((sum, row) => sum + row.matches, 0),
      24,
    );
    assert.equal(
      standings.rows.reduce((sum, row) => sum + row.wins, 0),
      12,
    );
    assert.ok(standings.rows.every((row) => row.matches === 6));

    await db.sql`insert into ballots (token_hash, run_id, run_version, ip_hash)
      select sha256(gen_random_uuid()::text::bytea), ${benchmark.id}, ${benchmark.version}, ${hash}
      from generate_series(1, ${limits.ipHardCap})`;
    const before = await count('ballots');
    const refused = await new Browser(ip).start();
    assert.equal(refused.status, 429);
    assert.deepEqual(refused.body, { error: 'rate_limited' });
    assert.equal(await count('ballots'), before);
    assert.equal((await careful.read()).status, 200);
    assert.equal((await new Browser('192.0.2.1').start()).status, 201);
    await db.sql`update ballots set created_at = created_at - interval '25 hours' where ip_hash = ${hash}`;
    assert.equal((await new Browser(ip).start()).status, 201);
  } finally {
    delete process.env.VERCEL;
  }
});

test('the database itself refuses votes that break the rules', async () => {
  await db.sql`truncate ballots cascade`;
  const browser = new Browser();
  await browser.start();
  const [{ id } = { id: '' }] = await db.sql<{ id: string }[]>`select id from ballots`;
  const [{ swapped } = { swapped: false }] = await db.sql<
    { swapped: boolean }[]
  >`select swapped from ballot_matches where ballot_id = ${id} and match = 1`;
  const insert = (match: number, pick: string, winner: number | null, swap = swapped) =>
    db.sql`insert into votes (ballot_id, match, swapped, pick, winner, elapsed_ms) values (${id}, ${match}, ${swap}, ${pick}, ${winner}, 5000)`;
  // A winner that disagrees with the stored order.
  await assert.rejects(insert(1, 'A', swapped ? 0 : 1), /votes_winner_matches_pick/);
  // An order other than the one stored for the match.
  await assert.rejects(insert(1, 'A', swapped ? 0 : 1, !swapped), /votes_ballot_match_order_fkey/);
  // A match outside the ballot.
  await assert.rejects(insert(13, 'both_mid', null), /votes_ballot_match_order_fkey/);
  await insert(1, 'both_mid', null);
  // A second vote for the same match.
  await assert.rejects(insert(1, 'both_mid', null), /votes_ballot_id_match_pk/);
  await assert.rejects(
    db.sql`insert into ballots (token_hash, run_id, run_version) values (${Buffer.alloc(8)}, 'r', 'v')`,
    /ballots_token_hash_length/,
  );
});
