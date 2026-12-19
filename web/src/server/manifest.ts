// No 'server-only' guard: next.config.ts, the leak check and the tests import it.
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { registry } from '../arena/models.ts';
import type { Edit, Prompt, PublicRun } from '../arena/scoring.ts';
import { ConfigError, runFile } from './env.ts';

export interface ManifestPrompt extends Prompt {
  edits: Edit[];
}

export interface Manifest {
  id: string;
  /** Changes whenever the clips change; ballots from another version are not resumed. */
  version: string;
  seconds: number;
  description: string;
  prompts: ManifestPrompt[];
}

export type ManifestSource = 'RUN_MANIFEST' | 'run.json' | 'example';

const clip = z.string().regex(/^[0-9a-f]{16}$/);
const line = z.string().trim().min(1).max(400);
const schema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    version: z.string().regex(/^[0-9a-f]{16}$/),
    seconds: z.number().positive().max(600),
    description: line,
    prompts: z
      .array(
        z.strictObject({
          name: z.string().trim().min(1).max(60),
          text: line,
          edits: z
            .array(
              z.strictObject({
                clip,
                model: z.string().refine((id) => registry.some((model) => model.id === id)),
              }),
            )
            .min(2),
        }),
      )
      .min(1),
  })
  .superRefine(({ prompts }, context) => {
    const issue = (message: string) => {
      context.addIssue({ code: 'custom', path: ['prompts'], message });
    };
    const distinct = (values: string[]) => new Set(values).size === values.length;
    if (!distinct(prompts.map((prompt) => prompt.name))) issue('a prompt name is used twice');
    if (!distinct(prompts.flatMap((prompt) => prompt.edits.map((edit) => edit.clip))))
      issue('a clip is used twice');
    const models = (prompt: ManifestPrompt) => prompt.edits.map((edit) => edit.model).sort();
    const first = prompts[0];
    if (!first) return;
    if (!distinct(models(first)) || prompts.some((prompt) => models(prompt).join() !== models(first).join()))
      issue('every prompt needs one edit from each model');
  });

export function parseManifest(text: string, source: ManifestSource): Manifest {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ConfigError(
      `${source} is not JSON. It must hold the run manifest that bench/tools/import_run.py writes.`,
    );
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success)
    throw new ConfigError(
      `${source} is not a run manifest: ${[...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || 'root'))].join(', ')}.`,
    );
  return parsed.data;
}

const example: Manifest = {
  id: 'example',
  version: '0000000000000000',
  seconds: 12,
  description: 'This is the example run: its edits do not exist.',
  prompts: ['Tabs', 'Spaces'].map((name, prompt) => ({
    name,
    text: `Make a hard edit of ${name}. Make no mistakes.`,
    edits: registry.slice(0, 4).map((model, edit) => ({
      clip: `${'ab'[prompt] ?? 'c'}00000000000000${edit + 1}`,
      model: registry[(edit + prompt) % 4]?.id ?? model.id,
    })),
  })),
};

type Source = Partial<Record<string, string | undefined>>;

export function readManifest(
  source: Source = process.env,
  file: string | null = runFile(),
): { manifest: Manifest; from: ManifestSource } {
  const text = source.RUN_MANIFEST?.trim();
  if (text) return { manifest: parseManifest(text, 'RUN_MANIFEST'), from: 'RUN_MANIFEST' };
  if (file && existsSync(file))
    return { manifest: parseManifest(readFileSync(file, 'utf8'), 'run.json'), from: 'run.json' };
  return { manifest: example, from: 'example' };
}

export function publicRunOf(manifest: Manifest): PublicRun {
  const competing = new Set(manifest.prompts.flatMap((prompt) => prompt.edits.map((edit) => edit.model)));
  return {
    id: manifest.id,
    seconds: manifest.seconds,
    description: manifest.description,
    prompts: manifest.prompts.map(({ name, text }) => ({ name, text })),
    models: registry.filter(({ id }) => competing.has(id)).map(({ id }) => id),
  };
}
