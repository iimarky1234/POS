import { build } from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const outDir = path.join(root, 'dist-electron');

await fs.mkdir(outDir, { recursive: true });

await Promise.all([
  build({
    entryPoints: [path.join(root, 'electron', 'main.ts')],
    outfile: path.join(outDir, 'main.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    external: ['electron', './server.cjs'],
    sourcemap: false,
  }),
  build({
    entryPoints: [path.join(root, 'server', 'index.ts')],
    outfile: path.join(outDir, 'server.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    external: ['express', 'cors', 'qrcode'],
    sourcemap: false,
  }),
]);

console.log('[build-electron] Built dist-electron/main.cjs and dist-electron/server.cjs');
