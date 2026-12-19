import { publicRunOf, readManifest } from '../src/server/manifest.ts';

const { manifest } = readManifest({}, null);
process.env.RUN_MANIFEST = JSON.stringify(manifest);
process.env.RUN_PUBLIC = JSON.stringify(publicRunOf(manifest));
