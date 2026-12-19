import 'server-only';
import { run, schedule, type Edit } from '../arena/scoring.ts';
import { ConfigError } from './env.ts';
import { publicRunOf, readManifest, type Manifest } from './manifest.ts';

export type Benchmark = Manifest;
export interface Pair {
  id: number;
  subject: string;
  clips: readonly [Edit, Edit];
}

const { manifest, from } = readManifest();
if (from === 'example' && !process.env.NODE_TEST_CONTEXT)
  console.warn(
    'No run manifest (RUN_MANIFEST or run.json): using the example, whose clips do not exist. See the README.',
  );

// RUN_PUBLIC is baked into the client bundle. Changing runs requires a rebuild.
if (JSON.stringify(publicRunOf(manifest)) !== JSON.stringify(run))
  throw new ConfigError(
    `The run manifest (${from}) is not the one this site was built with. Build and deploy again after changing it.`,
  );

export const benchmark: Benchmark = manifest;

export const pairs: readonly Pair[] = schedule.map(({ id, prompt, subject, edits }) => {
  const list = manifest.prompts[prompt]?.edits;
  const first = list?.[edits[0]],
    second = list?.[edits[1]];
  if (!first || !second) throw new Error(`No edits for match ${id + 1}`);
  return { id, subject, clips: [first, second] };
});
