// Runs a real agent (a bundled binary, or node standalone-agent.mjs) against a stub
// backend, in dry run, and checks that it reads its per-user config, registers with the
// right platform and answers a lock command. Nothing is locked.
//
// Usage: node smoke-agent.mjs <windows|linux> <command> [args...]

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { WebSocketServer } from 'ws';

const TIMEOUT_MS = 30_000;
const [platform, command, ...args] = process.argv.slice(2);
if (!['windows', 'linux'].includes(platform) || !command) {
  console.error('Usage: node smoke-agent.mjs <windows|linux> <command> [args...]');
  process.exit(2);
}

const home = mkdtempSync(join(tmpdir(), 'raiko-smoke-'));
const http = createServer((_req, res) => {
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ message: 'the smoke test has no claim codes' }));
});
const wss = new WebSocketServer({ server: http, path: '/ws' });

let agent;
let output = '';
let done = false;

function finish(problem) {
  if (done) return;
  done = true;
  clearTimeout(timer);
  agent?.once('exit', () => rmSync(home, { recursive: true, force: true }));
  agent?.kill();
  for (const client of wss.clients) client.terminate();
  http.close();
  if (problem) {
    console.error(`[smoke] FAILED: ${problem}\n--- agent output ---\n${output}`);
    process.exitCode = 1;
  } else {
    console.log(`[smoke] OK: the ${platform} agent registered and answered a dry-run lock.`);
  }
}

const timer = setTimeout(() => finish(`no answer within ${TIMEOUT_MS / 1000} s`), TIMEOUT_MS);

wss.on('connection', (socket) => {
  socket.on('message', (raw) => {
    const { type, payload } = JSON.parse(raw.toString());
    if (type === 'agent.register') {
      if (payload.agentId !== 'agent-smoke') return finish(`it ignored its config file (id ${payload.agentId})`);
      if (payload.platform !== platform) return finish(`it registered as "${payload.platform}"`);
      if (!payload.supportedCommands.includes('lock')) return finish('it does not offer lock');
      socket.send(JSON.stringify({ type: 'ack', payload: { message: 'registered' } }));
      socket.send(
        JSON.stringify({ type: 'command.dispatch', payload: { commandId: 'smoke-1', action: 'lock', args: {} } }),
      );
    }
    if (type === 'command.result') {
      const ok = payload.commandId === 'smoke-1' && payload.status === 'success' && payload.output.startsWith('[DRY RUN]');
      finish(ok ? undefined : `unexpected result ${JSON.stringify(payload)}`);
    }
  });
});

http.listen(0, '127.0.0.1', () => {
  // Where a real install keeps it, so the smoke test covers the lookup too.
  const config =
    platform === 'windows' ? join(home, 'R.A.I.K.O', 'config.json') : join(home, '.config', 'raiko', 'config.json');
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(
    config,
    JSON.stringify({
      backendWsUrl: `ws://127.0.0.1:${http.address().port}/ws`,
      authToken: 'smoke',
      agentId: 'agent-smoke',
      dryRun: true,
    }),
  );

  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('RAIKO_') && key !== 'XDG_CONFIG_HOME'),
  );
  agent = spawn(command, args, { env: { ...env, HOME: home, APPDATA: home }, stdio: ['ignore', 'pipe', 'pipe'] });
  agent.stdout.on('data', (chunk) => (output += chunk));
  agent.stderr.on('data', (chunk) => (output += chunk));
  agent.on('error', (error) => finish(`could not start it: ${error.message}`));
  agent.on('exit', (code) => finish(`it exited with code ${code}`));
});
