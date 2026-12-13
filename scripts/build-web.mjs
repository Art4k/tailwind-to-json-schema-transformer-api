import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import { buildOpenApiSpec } from '../dist/api/openapi.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const docsDir = path.join(rootDir, 'docs');
const assetsDir = path.join(docsDir, 'assets');

fs.mkdirSync(assetsDir, { recursive: true });

// 1. Bundle browser studio (uses real TS parser + real JSON-RPC USDC verifier)
await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'web', 'app.ts')],
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022'],
  outfile: path.join(assetsDir, 'app.js'),
  sourcemap: false,
});

// 2. Emit OpenAPI 3.1.0 spec into docs/openapi.json for static hosting
const spec = buildOpenApiSpec();
fs.writeFileSync(path.join(docsDir, 'openapi.json'), JSON.stringify(spec, null, 2) + '\n', 'utf8');

console.log('Built web studio bundle -> docs/assets/app.js & docs/openapi.json');
