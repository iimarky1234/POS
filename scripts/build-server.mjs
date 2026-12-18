import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist-server');

await fs.mkdir(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, 'server', 'start.ts')],
  outfile: path.join(outDir, 'server.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  sourcemap: false,
});

console.log('[build-server] Built dist-server/server.mjs');
