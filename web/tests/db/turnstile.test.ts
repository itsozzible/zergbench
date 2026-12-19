import assert from 'node:assert/strict';
import { after, afterEach, before, test } from 'node:test';
import { closeDatabase } from '../../src/server/db/client.ts';
import { turnstileAction } from '../../src/server/turnstile.ts';
import { Browser, count as countRows } from './browser.ts';
import { freshDatabase, type TestDatabase } from './database.ts';

let db: TestDatabase;
const realFetch = globalThis.fetch;
let seen: { url: string; body: string }[] = [];
let answer: () => Response = () => Response.json({ success: false });

before(async () => {
  db = await freshDatabase();
  process.env.TURNSTILE_SECRET_KEY = 'not-a-real-secret-only-for-this-test';
  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (!url.startsWith('https://challenges.cloudflare.com/')) return realFetch(input, init);
    seen.push({ url, body: init?.body instanceof URLSearchParams ? init.body.toString() : '' });
    return Promise.resolve(answer());
  };
});
afterEach(async () => {
  seen = [];
  await db.sql`truncate ballots cascade`;
});
after(async () => {
  globalThis.fetch = realFetch;
  delete process.env.TURNSTILE_SECRET_KEY;
  await closeDatabase();
  await db.drop();
});

const count = () => countRows(db, 'ballots');
const votes = () => countRows(db, 'votes');
const confirm = () => Response.json({ success: true, action: turnstileAction });

async function created(): Promise<Browser> {
  const browser = new Browser();
  const answer = await browser.create();
  assert.equal(answer.status, 201);
  assert.equal(answer.body.ballot?.verified, false);
  return browser;
}

test('a ballot is created without a token and without asking Cloudflare', async () => {
  await created();
  assert.equal(seen.length, 0);
  assert.equal(await count(), 1);
});

test('no vote is stored for a ballot that has not passed the check', async () => {
  const browser = await created();
  const answer = await browser.vote(1, 'A');
  assert.equal(answer.status, 403);
  assert.equal(answer.text, '{"error":"unverified"}');
  assert.equal(await votes(), 0);
  assert.equal((await browser.read()).body.ballot?.verified, false);
  assert.equal((await browser.create()).body.ballot?.verified, false);
  assert.equal(await count(), 1);
});

test('without a token, or with one Cloudflare rejects or confirms for another action, the ballot stays unverified', async () => {
  const browser = await created();
  const missing = await browser.verify();
  assert.equal(missing.status, 403);
  assert.equal(missing.text, '{"error":"forbidden"}');
  assert.equal(seen.length, 0);
  for (const reply of [
    () => Response.json({ success: false, 'error-codes': ['invalid-input-response'] }),
    () => Response.json({ success: true, action: 'login' }),
    () => new Response('bad gateway', { status: 502 }),
    () => new Response('not json'),
  ]) {
    answer = reply;
    const refused = await browser.verify({ turnstileToken: 'token' });
    assert.equal(refused.status, 403);
  }
  assert.equal((await browser.vote(1, 'A')).status, 403);
  assert.equal(await votes(), 0);
  const [row] = await db.sql`select verified_at from ballots`;
  assert.equal(row?.verified_at, null);
});

test('a confirmed token passes the ballot; its votes count and it needs no new token', async () => {
  answer = confirm;
  const browser = await created();
  const verified = await browser.verify({ turnstileToken: 'good-token' });
  assert.equal(verified.status, 200);
  assert.equal(verified.body.ballot?.verified, true);
  assert.equal(seen.length, 1);
  const sent = new URLSearchParams(seen[0]?.body);
  assert.equal(sent.get('secret'), process.env.TURNSTILE_SECRET_KEY);
  assert.equal(sent.get('response'), 'good-token');

  answer = () => Response.json({ success: false });
  assert.equal((await browser.verify()).status, 200);
  assert.equal((await browser.read()).body.ballot?.verified, true);
  assert.equal((await browser.vote(1, 'A')).status, 200);
  assert.equal(await votes(), 1);
  assert.equal(seen.length, 1);
});

test("the check needs this browser's ballot", async () => {
  answer = confirm;
  const stranger = new Browser();
  const answered = await stranger.verify({ turnstileToken: 'good-token' });
  assert.equal(answered.status, 404);
  assert.equal(answered.text, '{"error":"no_ballot"}');
  assert.equal(seen.length, 0);
});
