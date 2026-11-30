import { build } from 'esbuild';
import { readdirSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const tmpDir = '.tmp-tests';
rmSync(tmpDir, { recursive: true, force: true });
mkdirSync(tmpDir, { recursive: true });

const testFiles = readdirSync('test')
  .filter((f) => f.endsWith('.test.ts'))
  .map((f) => join('test', f));

await build({
  entryPoints: testFiles,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: ['node20'],
  outdir: tmpDir,
  outExtension: { '.js': '.mjs' },
});

// Build an ephemeral browser IIFE directly from src/ so browser layout tests
// always exercise current sources even when npm test runs without npm run build.
await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  format: 'iife',
  globalName: 'pgprism',
  footer: { js: 'if(typeof globalThis!=="undefined")globalThis.PGPrism=pgprism;' },
  target: ['es2020'],
  outfile: join(tmpDir, 'pgprism.iife.js'),
});

const built = readdirSync(tmpDir)
  .filter((f) => f.endsWith('.mjs'))
  .map((f) => join(tmpDir, f));

const res = spawnSync(process.execPath, ['--test', ...built], {
  stdio: 'inherit',
});

rmSync(tmpDir, { recursive: true, force: true });
process.exit(res.status ?? 1);
