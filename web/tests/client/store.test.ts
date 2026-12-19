import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { BallotView, WirePick } from '../../src/arena/wire.ts';

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  answer(status: number, body: unknown): void;
  fail(): void;
}
let calls: Call[] = [];

const memory = new Map<string, string>();
const storage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
};
Object.assign(globalThis, {
  window: globalThis,
  sessionStorage: storage,
  localStorage: storage,
  matchMedia: () => ({ matches: false }),
  document: { documentElement: { dataset: {} } },
});
globalThis.fetch = (input, init) =>
  new Promise<Response>((resolve, reject) => {
    calls.push({
      method: init?.method ?? 'GET',
      path: input instanceof Request ? input.url : input.toString(),
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null,
      answer: (status, body) => {
        resolve(Response.json(body, { status }));
      },
      fail: () => {
        reject(new TypeError('Failed to fetch'));
      },
    });
  });

const { arena, ballot, getState } = await import('../../src/arena/store.ts');

beforeEach(() => {
  calls = [];
  memory.clear();
  delete window.zergbenchArena;
});

async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function next(what: string): Promise<Call> {
  await settle();
  const call = calls.shift();
  assert.ok(call, `expected ${what}, but nothing was sent`);
  assert.equal(`${call.method} ${call.path}`, what);
  return call;
}
async function nothingSent(): Promise<void> {
  await settle();
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.path}`),
    [],
  );
}

const clipsOf = (match: number, swapped = false): [string, string] => {
  const a = match.toString(16).padStart(16, '0');
  const b = (match + 100).toString(16).padStart(16, 'a');
  return swapped ? [b, a] : [a, b];
};
const view = (
  picks: Partial<Record<number, WirePick>> = {},
  swapped = false,
  verified = true,
): BallotView => ({
  run: 'run-1',
  verified,
  matches: Array.from({ length: 12 }, (_, i) => ({
    match: i + 1,
    clips: clipsOf(i + 1, swapped),
    pick: picks[i + 1] ?? null,
  })),
  reveal: Object.keys(picks).length === 12 ? { run: 'run-1', version: 'v1', votes: [] } : null,
});
const all = (pick: WirePick): Partial<Record<number, WirePick>> =>
  Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, pick]));

async function loaded(picks: Partial<Record<number, WirePick>> = {}): Promise<void> {
  const loading = ballot.load(true);
  (await next('GET /api/ballot')).answer(200, { ballot: view(picks) });
  await loading;
  assert.equal(getState().sync, 'ready');
}

test('a new visitor gets a ballot at once, and it is verified while they watch', async () => {
  const loading = ballot.load(true);
  assert.equal(getState().sync, 'loading');
  (await next('GET /api/ballot')).answer(200, { ballot: null });
  (await next('POST /api/ballot')).answer(201, { ballot: view({}, false, false) });
  await loading;
  assert.equal(getState().sync, 'ready');
  assert.deepEqual(getState().clips[0], clipsOf(1));
  const check = await next('POST /api/ballot/verify');
  assert.deepEqual(check.body, {});
  check.answer(200, { ballot: view() });
  await nothingSent();
});

test("the document's own POST is used for the first ballot instead of a read", async () => {
  let answer: (response: Response) => void = () => undefined;
  window.zergbenchEarlyBallot = { created: true, response: new Promise((resolve) => (answer = resolve)) };
  const loading = ballot.load(true);
  await nothingSent();
  answer(Response.json({ ballot: view({}, false, false) }, { status: 201 }));
  await loading;
  assert.equal(getState().sync, 'ready');
  (await next('POST /api/ballot/verify')).answer(200, { ballot: view() });
  await nothingSent();
  assert.equal(window.zergbenchEarlyBallot, undefined);
});

test('a vote cast before the ballot is verified is shown at once and sent after the check', async () => {
  const loading = ballot.load(true);
  (await next('GET /api/ballot')).answer(200, { ballot: view({}, false, false) });
  await loading;
  const check = await next('POST /api/ballot/verify');
  arena.vote(0, 0);
  assert.equal(getState().picks[0], 0);
  await nothingSent();
  check.answer(200, { ballot: view() });
  (await next('POST /api/ballot/votes')).answer(200, { ballot: view({ 1: 'A' }) });
  await settle();
  assert.equal(getState().picks[0], 0);
  await nothingSent();
});

test('a vote the server holds back as unverified is sent again after a check', async () => {
  await loaded();
  arena.vote(0, 0);
  (await next('POST /api/ballot/votes')).answer(403, { error: 'unverified' });
  (await next('POST /api/ballot/verify')).answer(200, { ballot: view() });
  (await next('POST /api/ballot/votes')).answer(200, { ballot: view({ 1: 'A' }) });
  await settle();
  assert.equal(getState().picks[0], 0);
  await nothingSent();
});

test('opening the arena while the leaderboard loads without creating still gets a ballot', async () => {
  const withoutCreate = ballot.load(false);
  const withCreate = ballot.load(true);
  (await next('GET /api/ballot')).answer(200, { ballot: null });
  await withoutCreate;
  (await next('GET /api/ballot')).answer(200, { ballot: null });
  (await next('POST /api/ballot')).answer(201, { ballot: view({}, false, false) });
  await withCreate;
  (await next('POST /api/ballot/verify')).answer(200, { ballot: view() });
  assert.equal(getState().sync, 'ready');
  await nothingSent();
});

test('a vote carries the clips the tab showed and is shown before the server answers', async () => {
  await loaded();
  arena.vote(2, 1, [12_000, 11_000]);
  assert.equal(getState().picks[2], 1);
  const call = await next('POST /api/ballot/votes');
  assert.deepEqual(call.body, { match: 3, pick: 'B', clips: clipsOf(3), watched: [12_000, 11_000] });
  call.answer(200, { ballot: view({ 3: 'B' }) });
  await settle();
  assert.equal(getState().picks[2], 1);
  arena.vote(2, 0);
  await nothingSent();
});

test('a vote is retried after a server error and after a network failure, and sent once each time', async () => {
  await loaded();
  arena.vote(0, 0);
  (await next('POST /api/ballot/votes')).answer(500, { error: 'unavailable' });
  assert.equal(getState().picks[0], 0);
  await sleep(1100);
  const second = await next('POST /api/ballot/votes');
  assert.deepEqual(second.body, { match: 1, pick: 'A', clips: clipsOf(1) });
  second.fail();
  await sleep(2100);
  (await next('POST /api/ballot/votes')).answer(200, { ballot: view({ 1: 'A' }) });
  await settle();
  assert.equal(getState().picks[0], 0);
  assert.equal(getState().toast, 'Vote saved.');
  await nothingSent();
});

test('a conflict shows the vote the server kept', async () => {
  await loaded();
  arena.vote(1, 0);
  (await next('POST /api/ballot/votes')).answer(409, { error: 'conflict', ballot: view({ 2: 'B' }) });
  await settle();
  assert.equal(getState().picks[1], 1);
  assert.match(getState().toast, /already had your vote/);
});

test('a stale vote shows the stored ballot in its own order, without the vote', async () => {
  await loaded();
  arena.vote(4, 0);
  (await next('POST /api/ballot/votes')).answer(409, { error: 'stale', ballot: view({}, true) });
  await settle();
  assert.equal(getState().picks[4], undefined);
  assert.deepEqual(getState().clips[4], clipsOf(5, true));
  assert.match(getState().toast, /outdated ballot/);
  arena.vote(4, 0);
  assert.deepEqual((await next('POST /api/ballot/votes')).body?.clips, clipsOf(5, true));
});

test('a vote the server refuses as invalid is taken back', async () => {
  await loaded();
  arena.vote(6, 2);
  (await next('POST /api/ballot/votes')).answer(400, { error: 'bad_request' });
  await settle();
  assert.equal(getState().picks[6], undefined);
  assert.match(getState().toast, /not accepted/);
});

test('an expired ballot is forgotten and a new one started', async () => {
  await loaded({ 1: 'A' });
  arena.vote(1, 0);
  (await next('POST /api/ballot/votes')).answer(404, { error: 'no_ballot' });
  await settle();
  assert.deepEqual(getState().picks, {});
  (await next('GET /api/ballot')).answer(200, { ballot: null });
  (await next('POST /api/ballot')).answer(201, { ballot: view({}, true, false) });
  (await next('POST /api/ballot/verify')).answer(200, { ballot: view({}, true) });
  await settle();
  assert.equal(getState().sync, 'ready');
  assert.deepEqual(getState().clips[0], clipsOf(1, true));
});

test('an older reply arriving last does not take back a newer vote or the reveal', async () => {
  await loaded();
  arena.vote(0, 0);
  arena.vote(1, 1);
  const [first, second] = [await next('POST /api/ballot/votes'), await next('POST /api/ballot/votes')];
  second.answer(200, { ballot: view({ 1: 'A', 2: 'B' }) });
  await settle();
  first.answer(200, { ballot: view({ 1: 'A' }) });
  await settle();
  assert.deepEqual(getState().picks, { 0: 0, 1: 1 });

  const eleven: Partial<Record<number, WirePick>> = { ...all('A'), 1: 'A', 2: 'B' };
  delete eleven[11];
  delete eleven[12];
  for (let match = 3; match <= 10; match++) {
    arena.vote(match - 1, 0);
    const call = await next('POST /api/ballot/votes');
    call.answer(200, {
      ballot: view(Object.fromEntries(Object.entries(eleven).filter(([m]) => Number(m) <= match))),
    });
  }
  arena.vote(10, 0);
  arena.vote(11, 0);
  const [eleventh, twelfth] = [await next('POST /api/ballot/votes'), await next('POST /api/ballot/votes')];
  twelfth.answer(200, { ballot: view({ ...eleven, 11: 'A', 12: 'A' }) });
  await settle();
  assert.ok(getState().reveal);
  eleventh.answer(200, { ballot: view({ ...eleven, 11: 'A' }) });
  await settle();
  assert.ok(getState().reveal);
  assert.equal(Object.keys(getState().picks).length, 12);
});

test('a browser that drops the cookie is told so and does not keep starting ballots', async () => {
  const loading = ballot.load(true);
  (await next('GET /api/ballot')).answer(200, { ballot: null });
  (await next('POST /api/ballot')).answer(201, { ballot: view({}, false, false) });
  await loading;
  arena.vote(0, 0);
  (await next('POST /api/ballot/verify')).answer(404, { error: 'no_ballot' });
  await settle();
  assert.equal(getState().sync, 'blocked');
  assert.match(getState().problem, /cookie/);
  assert.deepEqual(getState().picks, {});
  await ballot.load(true);
  await nothingSent();
});

test('a refused ballot stays refused with the reason until the visitor tries again', async () => {
  {
    const loading = ballot.load(true);
    (await next('GET /api/ballot')).answer(200, { ballot: null });
    (await next('POST /api/ballot')).answer(429, { error: 'rate_limited' });
    await loading;
    assert.equal(getState().sync, 'refused');
    assert.match(getState().problem, /Too many ballots/);
    await ballot.load(true);
    await nothingSent();
  }
  {
    delete window.zergbenchArena;
    const loading = ballot.load(true);
    (await next('GET /api/ballot')).answer(200, { ballot: null });
    (await next('POST /api/ballot')).answer(201, { ballot: view({}, false, false) });
    await loading;
    arena.vote(0, 0);
    (await next('POST /api/ballot/verify')).answer(403, { error: 'forbidden' });
    await settle();
    assert.equal(getState().sync, 'refused');
    assert.match(getState().problem, /verified as a person/);
    assert.deepEqual(getState().picks, {});
    await ballot.load(true);
    await nothingSent();
  }
  const retrying = ballot.retry();
  (await next('GET /api/ballot')).answer(200, { ballot: view({}, false, false) });
  await retrying;
  (await next('POST /api/ballot/verify')).answer(200, { ballot: view() });
  await settle();
  assert.equal(getState().sync, 'ready');
  assert.equal(getState().problem, '');
  await nothingSent();
});

test('a server that cannot be reached is retried until it answers', async () => {
  const loading = ballot.load(true);
  (await next('GET /api/ballot')).fail();
  await settle();
  assert.equal(getState().sync, 'offline');
  await sleep(1100);
  (await next('GET /api/ballot')).answer(200, { ballot: view({ 1: 'B' }) });
  await loading;
  assert.equal(getState().sync, 'ready');
  assert.equal(getState().picks[0], 1);
});
