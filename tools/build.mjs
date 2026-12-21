// Bundles standalone-agent.mjs into a single binary that needs no Node install.
//
// Usage from the tools/ directory:
//   npm install
//   npm run bundle          -> dist/raiko-agent.exe     (Windows)
//   npm run bundle:linux    -> dist/raiko-agent-linux   (Linux x64)
//
// RAIKO_SERVER_URL is the server the agent will use, so nobody has to type it:
//   RAIKO_SERVER_URL=https://raiko.example.com npm run bundle

import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { TARGETS, pkgArgs, targetFromArgs } from './agent-targets.mjs';
import { serverAddress } from './server-address.mjs';
import { hideConsole } from './windows-exe.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = join(HERE, 'dist');
const BUNDLE = join(DIST, 'agent.cjs');
const TARGET = targetFromArgs(process.argv.slice(2));
const EXE = join(DIST, TARGETS[TARGET].file);
const SERVER = process.env.RAIKO_SERVER_URL ? serverAddress(process.env.RAIKO_SERVER_URL).origin : '';
console.log(SERVER ? `[build] Server: ${SERVER}` : '[build] No RAIKO_SERVER_URL: this build only looks for a server on its own PC.');

// Only this target's files: building one keeps the other binary.
mkdirSync(DIST, { recursive: true });
rmSync(BUNDLE, { force: true });
rmSync(EXE, { force: true });

console.log('[build] Bundling agent with esbuild ->', BUNDLE);
await build({
  entryPoints: [join(HERE, 'standalone-agent.mjs')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  outfile: BUNDLE,
  define: { 'process.env.RAIKO_BUILT_IN_SERVER': JSON.stringify(SERVER) },
  banner: { js: '/* R.A.I.K.O Standalone Agent (bundled) */' },
  // import.meta.url is unreachable when process.pkg is set (the only case
  // we run as CJS), so the warning is dead-code noise.
  logOverride: { 'empty-import-meta': 'silent' },
});

// Invoke pkg's JS entry directly via node — avoids the .cmd shim, which
// breaks on Windows + Node 22 when paths contain spaces.
const require = createRequire(import.meta.url);
const pkgEntry = require.resolve('@yao-pkg/pkg/lib-es5/bin.js');

console.log(`[build] Producing the ${TARGET} binary with pkg ->`, EXE);
execFileSync(process.execPath, [pkgEntry, ...pkgArgs(TARGET, BUNDLE, EXE)], { stdio: 'inherit' });
if (TARGET === 'linux') chmodSync(EXE, 0o755);
else hideConsole(EXE);

console.log('[build] Done. Start it and scan the code it shows.');
