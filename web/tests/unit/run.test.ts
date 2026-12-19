import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { registry } from '../../src/arena/models.ts';
import { matchCount, models, pairings, prompts, schedule, scheduleOf } from '../../src/arena/scoring.ts';
import { clipPath } from '../../src/lib/media.ts';
import { ConfigError, runFile } from '../../src/server/env.ts';
import { publicRunOf, readManifest } from '../../src/server/manifest.ts';
import { benchmark, pairs } from '../../src/server/run.ts';

const own = readManifest({}, runFile());
const ownClips = own.manifest.prompts.flatMap((prompt) => prompt.edits.map((edit) => edit.clip));
const file = (clip: string, extension: 'mp4' | 'webp') =>
  new URL('../../public/media/' + clipPath(own.manifest.id, clip, extension), import.meta.url);

const noClips = !ownClips.some((clip) => existsSync(file(clip, 'mp4')));
const skip = noClips && 'no clips in public/media (see the README)';

test("each clip of this checkout's run has a poster", { skip }, () => {
  for (const clip of ownClips) assert.ok(readFileSync(file(clip, 'webp')).length > 0, clip);
});

test("each clip of this checkout's run is named by the hash of its video", { skip }, () => {
  for (const clip of ownClips) {
    const hash = createHash('sha256')
      .update(readFileSync(file(clip, 'mp4')))
      .digest('hex');
    assert.equal(hash.slice(0, 16), clip);
  }
});

const clips = benchmark.prompts.flatMap((prompt) => prompt.edits.map((edit) => edit.clip));

test('the manifest comes from RUN_MANIFEST, then run.json, then the example, and must be well formed', () => {
  const text = JSON.stringify(benchmark);
  const other = text.replaceAll(`"id":"${benchmark.id}"`, '"id":"another-run"');
  assert.deepEqual(readManifest({ RUN_MANIFEST: text }, null), { manifest: benchmark, from: 'RUN_MANIFEST' });
  assert.equal(readManifest({ RUN_MANIFEST: other }).manifest.id, 'another-run');
  assert.equal(readManifest({}, null).from, 'example');
  assert.equal(readManifest({ RUN_MANIFEST: ' ' }, null).from, 'example');
  const [one, two] = benchmark.prompts;
  assert.ok(one && two);
  const [first, second] = one.edits;
  assert.ok(first && second);
  const withPrompts = (list: unknown[]) => JSON.stringify({ ...benchmark, prompts: list });
  const broken = [
    'not json',
    '{}',
    JSON.stringify({ ...benchmark, extra: 1 }),
    JSON.stringify({ ...benchmark, version: 'v2' }),
    JSON.stringify({ ...benchmark, seconds: 0 }),
    withPrompts([]),
    // A model without an edit for one prompt.
    withPrompts([one, { ...two, edits: two.edits.slice(1) }]),
    // One edit per prompt is no comparison.
    withPrompts([{ ...one, edits: [first] }]),
    withPrompts([one, { ...two, name: one.name }]),
    withPrompts([one, { ...two, edits: one.edits }]),
    text.replace(first.model, 'unknown-model'),
    // One model twice in a prompt.
    withPrompts([{ ...one, edits: [first, { ...second, model: first.model }, ...one.edits.slice(2)] }, two]),
  ];
  for (const bad of broken)
    assert.throws(
      () => readManifest({ RUN_MANIFEST: bad }, null),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError, bad);
        for (const clip of clips) assert.ok(!error.message.includes(clip));
        return true;
      },
    );
});

test('a run may have any prompts, any number of them, and any of the known models', () => {
  const edits = (prompt: number, count: number) =>
    registry.slice(0, count).map((model, i) => ({ clip: `${prompt}${i}`.padEnd(16, 'f'), model: model.id }));
  const shaped = (names: string[], count: number) => ({
    id: 'run-02',
    version: 'f'.repeat(16),
    seconds: 20,
    description: 'Twenty seconds, landscape.',
    prompts: names.map((name, i) => ({ name, text: `Animate ${name} in one shot.`, edits: edits(i, count) })),
  });
  for (const [names, count] of [
    [['Rust'], 2],
    [['Rust', 'Zig', 'Go'], 3],
    [['A film about bees'], 4],
  ] as const) {
    const { manifest } = readManifest({ RUN_MANIFEST: JSON.stringify(shaped([...names], count)) }, null);
    const open = publicRunOf(manifest);
    assert.deepEqual(
      open.prompts.map((prompt) => prompt.name),
      names,
    );
    assert.equal(open.models.length, count);
    assert.equal(open.seconds, 20);
    assert.ok(!/[0-9a-f]{16}/.test(JSON.stringify(open)));
    assert.deepEqual(
      open.models,
      registry.slice(0, count).map((model) => model.id),
    );
    assert.equal(scheduleOf(open.prompts, count).length, (names.length * count * (count - 1)) / 2);
  }
});

test('every pair of edits meets once, in rounds that show each edit once', () => {
  for (let n = 2; n <= 9; n++) {
    const pairs = pairings(n);
    assert.equal(pairs.length, (n * (n - 1)) / 2, `${n} edits`);
    assert.equal(new Set(pairs.map(([a, b]) => `${a}-${b}`)).size, pairs.length);
    assert.ok(pairs.every(([a, b]) => a < b && b < n));
    const perRound = Math.floor(n / 2);
    for (let start = 0; start < pairs.length; start += perRound) {
      const round = pairs.slice(start, start + perRound).flat();
      assert.equal(new Set(round).size, round.length, `${n} edits, round at ${start}`);
    }
  }
  const three = scheduleOf(
    ['a', 'b', 'c'].map((name) => ({ name, text: name })),
    5,
  );
  assert.equal(three.length, 30);
  three.forEach((slot, i) => {
    assert.equal(slot.id, i);
    assert.equal(slot.prompt, i % 3);
  });
});

test('each pair of models meets once per prompt, and the first round shows every edit', () => {
  const seen = new Set<string>();
  const first = new Set<string>();
  const firstRound = prompts.length * Math.floor(models.length / 2);
  assert.equal(pairs.length, matchCount);
  assert.equal(matchCount, (prompts.length * models.length * (models.length - 1)) / 2);
  for (const {
    id,
    subject,
    clips: [a, b],
  } of pairs) {
    assert.equal(subject, prompts[id % prompts.length]?.name);
    assert.equal(schedule[id]?.subject, subject);
    assert.notEqual(a.model, b.model);
    seen.add([subject, a.model, b.model].sort().join('/'));
    if (id < firstRound) first.add(a.clip).add(b.clip);
  }
  assert.equal(seen.size, matchCount);
  assert.equal(first.size, clips.length);
});

test('what the browser is built with names no clip, and the schedule no model', () => {
  const open = JSON.stringify(publicRunOf(benchmark));
  const slots = JSON.stringify(schedule);
  for (const prompt of benchmark.prompts)
    for (const { clip, model } of prompt.edits) {
      assert.ok(!open.includes(clip) && !slots.includes(clip));
      assert.ok(!slots.includes(model));
    }
});
