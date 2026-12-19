import assert from 'node:assert/strict';
import test from 'node:test';
import { models, resultsFor } from '../../src/arena/scoring.ts';
import type { WirePick } from '../../src/arena/wire.ts';
import {
  displayed,
  publicBoard,
  drawOrder,
  fastBallot,
  ipDecision,
  standingsOf,
  viewOf,
  voteFlags,
  winnerOf,
  type StoredMatch,
} from '../../src/server/ballot.ts';
import { flags, limits } from '../../src/server/limits.ts';
import { benchmark, pairs } from '../../src/server/run.ts';

const modelIds = models.map((model) => model.id);

test('the order is one fair bit per match from the random bytes', () => {
  assert.deepEqual(drawOrder(Uint8Array.of(0, 0)), Array<boolean>(12).fill(false));
  assert.deepEqual(drawOrder(Uint8Array.of(0xff, 0x0f)), Array<boolean>(12).fill(true));
  assert.deepEqual(drawOrder(Uint8Array.of(0b101, 0b1000)).slice(0, 3), [true, false, true]);
  assert.equal(drawOrder(Uint8Array.of(0, 0b1000))[11], true);
  assert.throws(() => drawOrder(Uint8Array.of(1)));
  const swapped = Array<number>(12).fill(0);
  for (let i = 0; i < 400; i++)
    drawOrder().forEach((bit, m) => (swapped[m] = (swapped[m] ?? 0) + Number(bit)));
  assert.ok(
    swapped.every((n) => n > 120 && n < 280),
    String(swapped),
  );
});

test('a displayed pick resolves against the stored order', () => {
  assert.equal(winnerOf('A', false), 0);
  assert.equal(winnerOf('B', false), 1);
  assert.equal(winnerOf('A', true), 1);
  assert.equal(winnerOf('B', true), 0);
  assert.equal(winnerOf('both_mid', true), null);
  const pair = pairs[3];
  assert.ok(pair);
  const [A, B] = displayed(4, true);
  assert.equal(A, pair.clips[1]);
  assert.equal(B, pair.clips[0]);
  for (const swapped of [false, true])
    for (const pick of ['A', 'B'] as const) {
      const shown = displayed(4, swapped)[pick === 'A' ? 0 : 1];
      const winner = winnerOf(pick, swapped);
      assert.ok(winner !== null);
      assert.equal(pair.clips[winner], shown);
    }
});

const ballotOf = (order: boolean[], pick: (match: number) => WirePick | null): StoredMatch[] =>
  order.map((swapped, i) => ({ match: i + 1, swapped, pick: pick(i + 1) }));

test('an incomplete ballot names clips in display order and never a model', () => {
  const order = drawOrder(Uint8Array.of(0b10110010, 0b0110));
  for (const cast of [0, 1, 11]) {
    const view = viewOf(
      ballotOf(order, (m) => (m <= cast ? 'A' : null)),
      cast > 0,
    );
    assert.equal(view.reveal, null);
    assert.equal(view.matches.length, 12);
    const text = JSON.stringify(view);
    for (const model of modelIds) assert.ok(!text.includes(model), `${model} leaked with ${cast} votes`);
    for (const [i, m] of view.matches.entries()) {
      const [A, B] = displayed(i + 1, order[i] ?? false);
      assert.deepEqual(m.clips, [A.clip, B.clip]);
      assert.equal(m.pick, i < cast ? 'A' : null);
    }
  }
});

test('a complete ballot carries the reveal of its own order and picks', () => {
  const order = drawOrder(Uint8Array.of(0b01010101, 0b1010));
  const picks: WirePick[] = ['A', 'B', 'both_mid'];
  const view = viewOf(
    ballotOf(order, (m) => picks[m % 3] ?? null),
    true,
  );
  const reveal = view.reveal;
  assert.ok(reveal);
  assert.equal(reveal.run, benchmark.id);
  assert.equal(reveal.version, benchmark.version);
  assert.equal(reveal.votes.length, 12);
  for (const vote of reveal.votes) {
    const [A, B] = displayed(vote.match, order[vote.match - 1] ?? false);
    assert.deepEqual([vote.A, vote.B], [A, B]);
    assert.equal(vote.pick, { A: 'A', B: 'B', both_mid: 'Both mid' }[picks[vote.match % 3] ?? 'A']);
  }
  const { complete, rows } = resultsFor(reveal.votes);
  assert.ok(complete);
  assert.ok(rows.every((row) => row.matches === 6));
});

test('personal results follow the displayed side, and Both mid counts for neither model', () => {
  const preferred = modelIds[2];
  assert.ok(preferred);
  const order = drawOrder(Uint8Array.of(0b10101010, 0b1010));
  const view = viewOf(
    ballotOf(order, (m) => {
      const [A, B] = displayed(m, order[m - 1] ?? false);
      return A.model === preferred ? 'A' : B.model === preferred ? 'B' : 'both_mid';
    }),
    true,
  );
  assert.ok(view.reveal);
  const { complete, rows } = resultsFor(view.reveal.votes);
  assert.ok(complete);
  const [top] = rows;
  assert.ok(top);
  assert.equal(top.id, preferred);
  assert.ok(rows.every((row) => row.matches === 6 && row.wins === (row.id === preferred ? 6 : 0)));
});

test('the 3 s interval applies to matches with a clip not voted on before, a low floor to the rest', () => {
  const rules: { minVoteIntervalMs: number; minRepeatVoteIntervalMs: number } = limits;
  const { minVoteIntervalMs: full, minRepeatVoteIntervalMs: floor } = rules;
  assert.ok(floor < 1000 && floor < full);
  assert.deepEqual(voteFlags(0, 1, []), [flags.fastVote]);
  assert.deepEqual(voteFlags(full - 1, 1, []), [flags.fastVote]);
  assert.deepEqual(voteFlags(full, 1, []), []);
  // In schedule order every clip has been voted on by match 4.
  const firstFour = [1, 2, 3, 4];
  for (let match = 5; match <= 12; match++) {
    assert.deepEqual(voteFlags(floor, match, firstFour), [], `match ${match}`);
    assert.deepEqual(voteFlags(floor - 1, match, firstFour), [flags.fastVote], `match ${match}`);
  }
  // Match 5 pairs the first prompt's edits 0 and 2: after only match 1 (its edits 0 and 3), edit 2 is new.
  assert.deepEqual(voteFlags(floor, 5, [1]), [flags.fastVote]);
  assert.deepEqual(voteFlags(full, 5, [1]), []);
  // After matches 1 and 3 (its edits 0 to 3) it is familiar; the second prompt's clips are not.
  assert.deepEqual(voteFlags(floor, 5, [1, 3]), []);
  assert.deepEqual(voteFlags(floor, 6, [1, 3]), [flags.fastVote]);
  assert.equal(fastBallot(limits.fastVotesPerBallot - 1), false);
  assert.equal(fastBallot(limits.fastVotesPerBallot), true);
});

test('the IP caps flag past the soft cap and refuse past the hard cap', () => {
  assert.equal(ipDecision(0), 'accept');
  assert.equal(ipDecision(limits.ipSoftCap - 1), 'accept');
  assert.equal(ipDecision(limits.ipSoftCap), 'flag');
  assert.equal(ipDecision(limits.ipHardCap - 1), 'flag');
  assert.equal(ipDecision(limits.ipHardCap), 'reject');
  assert.ok(limits.ipHardCap > 5 * limits.ipSoftCap);
});

test('the aggregate counts matchups for both models and wins for the winner', () => {
  const empty = standingsOf([]);
  assert.equal(empty.votes, 0);
  assert.deepEqual(
    empty.rows.map((row) => row.id),
    modelIds,
  );
  assert.ok(empty.rows.every((row) => row.matches === 0 && row.wins === 0));

  const git = pairs[0];
  const llvm = pairs[1];
  assert.ok(git && llvm);
  const { rows, votes } = standingsOf([
    { match: 1, winner: 0, votes: 3 },
    { match: 1, winner: 1, votes: 1 },
    { match: 1, winner: null, votes: 2 },
    { match: 2, winner: 1, votes: 4 },
  ]);
  assert.equal(votes, 10);
  const expected = new Map(modelIds.map((id) => [id, { wins: 0, matches: 0 }]));
  const add = (model: string, wins: number, matches: number) => {
    const entry = expected.get(model);
    assert.ok(entry);
    entry.wins += wins;
    entry.matches += matches;
  };
  add(git.clips[0].model, 3, 6);
  add(git.clips[1].model, 1, 6);
  add(llvm.clips[0].model, 0, 4);
  add(llvm.clips[1].model, 4, 4);
  for (const { id, wins, matches } of rows) assert.deepEqual({ wins, matches }, expected.get(id), id);
  assert.equal(
    rows.reduce((sum, r) => sum + r.matches, 0),
    20,
  );
  const rates = rows.map((r) => (r.matches ? r.wins / r.matches : -1));
  assert.deepEqual(
    rates,
    [...rates].sort((x, y) => y - x),
  );
});

const spread = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    match: (i % 12) + 1,
    winner: ([0, 1, null] as const)[(i * 7) % 3] ?? null,
    votes: 1,
  }));

test('below the threshold the public board shows nothing, and one vote changes nothing', () => {
  const { lowSampleVotes } = limits;
  for (const n of [0, 1, 2, Math.floor(lowSampleVotes / 2), lowSampleVotes - 2])
    assert.deepEqual(
      publicBoard(standingsOf(spread(n))),
      publicBoard(standingsOf(spread(n + 1))),
      `${n} votes`,
    );
  assert.deepEqual(publicBoard(standingsOf(spread(1))), { ranked: false });
  assert.deepEqual(publicBoard(standingsOf([{ match: 1, winner: 0, votes: 1 }])), { ranked: false });
  assert.equal(publicBoard(standingsOf(spread(lowSampleVotes))).ranked, true);
});

test('above the threshold the public board holds rounded rates and a rounded total, no counts', () => {
  const rules: { lowSampleVotes: number; publicVoteStep: number } = limits;
  assert.ok(rules.lowSampleVotes >= rules.publicVoteStep);
  const n = limits.lowSampleVotes + 37;
  const standings = standingsOf(spread(n));
  const board = publicBoard(standings);
  assert.ok(board.ranked);
  assert.equal(board.votes, Math.floor(n / limits.publicVoteStep) * limits.publicVoteStep);
  assert.ok(board.votes <= n && board.votes % limits.publicVoteStep === 0);
  for (const row of board.rows) {
    assert.deepEqual(Object.keys(row).sort(), ['id', 'winRate']);
    const value = row.winRate;
    assert.ok(value === null || (Number.isInteger(value) && value >= 0 && value <= 100));
    const exact = standings.rows.find((r) => r.id === row.id);
    assert.ok(exact);
    assert.equal(row.winRate, Math.round((100 * exact.wins) / exact.matches));
  }
  const text = JSON.stringify(board);
  const counts = [n, ...standings.rows.flatMap((r) => [r.wins, r.matches])];
  for (const count of counts.filter((c) => c > 100))
    assert.ok(!text.includes(String(count)), `count ${count} exposed`);
  assert.deepEqual(
    board.rows.map((r) => r.id),
    standings.rows.map((r) => r.id),
  );
});
