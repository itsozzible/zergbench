// Use the same manifest as the build so the clip IDs match.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { readManifest } from '../src/server/manifest.ts';

const root = new URL('..', import.meta.url).pathname;
const build = join(root, '.next');
const { manifest: run, from } = readManifest(process.env, join(root, 'run.json'));
const clips = run.prompts.flatMap((prompt) => prompt.edits.map((edit) => edit.clip));

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

// Prerendered output; .js and .js.map files there are server code.
const served = /\.(html|rsc|meta|body|json|txt|xml|segment\.rsc)$/;
const groups: [string, (path: string) => boolean][] = [
  [join(build, 'static'), () => true],
  [join(build, 'server', 'app'), (path) => served.test(path) && !path.endsWith('.nft.json')],
];

if (!existsSync(join(build, 'BUILD_ID'))) {
  console.error('No production build in .next. Run `npm run build` first.');
  process.exit(1);
}
const scanned: Record<string, number> = {};
const leaks: string[] = [];
for (const [dir, include] of groups) {
  let count = 0;
  for (const path of files(dir)) {
    if (!include(path)) continue;
    count++;
    const text = readFileSync(path).toString('latin1');
    for (const clip of clips) if (text.includes(clip)) leaks.push(`${relative(root, path)}: ${clip}`);
  }
  scanned[relative(root, dir)] = count;
}

// Guard against a check that passes because it looked in the wrong place.
const edits = run.prompts[0]?.edits.length ?? 0;
const last = (run.prompts.length * edits * (edits - 1)) / 2;
const expected = ['index.html', 'leaderboard.html', 'methodology.html', 'match/1.html', `match/${last}.html`];
const missing = expected.filter((page) => !existsSync(join(build, 'server', 'app', page)));
const scripts = [...files(join(build, 'static'))].filter((path) => path.endsWith('.js')).length;
if (missing.length || scripts === 0) {
  console.error(`The build does not look complete: missing ${missing.join(', ') || 'browser scripts'}.`);
  process.exit(1);
}

if (leaks.length) {
  console.error(`Clip ids found in served build output:\n${leaks.join('\n')}`);
  process.exit(1);
}
console.log(
  `No clip id of run ${run.id} (${from === 'example' ? 'the example manifest' : from}) in ${Object.entries(
    scanned,
  )
    .map(([dir, n]) => `${n} files under ${dir}`)
    .join(' or ')} (${scripts} browser scripts).`,
);
