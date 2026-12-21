// Runs a real agent (a bundled binary, or node standalone-agent.mjs) against a stub
// backend, in dry run: it must set itself up, keep its secret encrypted, answer a lock
// command, and use the same secret when started again. Nothing is locked.
//
// Usage: node smoke-agent.mjs <windows|linux> <command> [args...]

import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { WebSocketServer } from 'ws';

const TIMEOUT_MS = 45_000;
const SECRET = 'raiko_pc_smoke-test-secret';
const [platform, command, ...args] = process.argv.slice(2);
if (!['windows', 'linux'].includes(platform) || !command) {
  console.error('Usage: node smoke-agent.mjs <windows|linux> <command> [args...]');
  process.exit(2);
}

const home = mkdtempSync(join(tmpdir(), 'raiko-smoke-'));
// Where a real install keeps its files, so the smoke test covers the lookup too.
const folder = platform === 'windows' ? join(home, 'R.A.I.K.O') : join(home, '.config', 'raiko');
let enrolled = 0;
let starts = 0;

const http = createServer((request, response) => {
  const reply = (status, body) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
  };
  if (request.url === '/api/agents/enroll') {
    enrolled++;
    return reply(201, { agentId: 'pc-smoke', credential: SECRET });
  }
  if (request.headers.authorization !== `Bearer ${SECRET}`) return reply(401, { error: 'wrong secret' });
  return reply(201, { owned: false, code: 'SMOK-E234', expiresAt: new Date(Date.now() + 600_000).toISOString() });
});
const wss = new WebSocketServer({ server: http, path: '/ws' });

let agent;
let output = '';
let done = false;

function finish(problem) {
  if (done) return;
  done = true;
  clearTimeout(timer);
  agent?.once('exit', () => rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  agent?.kill();
  for (const client of wss.clients) client.terminate();
  http.close();
  if (problem) {
    console.error(`[smoke] FAILED: ${problem}\n--- agent output ---\n${output}`);
    process.exitCode = 1;
  } else {
    console.log(`[smoke] OK: the ${platform} agent set itself up, answered a dry-run lock and came back with the same secret.`);
  }
}

const timer = setTimeout(() => finish(`no answer within ${TIMEOUT_MS / 1000} s`), TIMEOUT_MS);

wss.on('connection', (socket, request) => {
  if (request.headers.authorization !== `Bearer ${SECRET}`) return finish('it connected without its secret');
  socket.on('message', (raw) => {
    const { type, payload } = JSON.parse(raw.toString());
    if (type === 'agent.register') {
      if (payload.agentId !== 'pc-smoke') return finish(`it registered with the ID ${payload.agentId}`);
      if (payload.name !== 'Smoke PC') return finish(`it ignored its config file (name ${payload.name})`);
      if (payload.platform !== platform) return finish(`it registered as "${payload.platform}"`);
      if (!payload.supportedCommands.includes('lock')) return finish('it does not offer lock');
      socket.send(JSON.stringify({ type: 'ack', payload: { message: 'registered' } }));
      socket.send(JSON.stringify({ type: 'agent.status', payload: { owned: false } }));
      socket.send(
        JSON.stringify({ type: 'command.dispatch', payload: { commandId: `smoke-${starts}`, action: 'lock', args: {} } }),
      );
    }
    if (type === 'command.result') {
      const ok = payload.commandId === `smoke-${starts}` && payload.status === 'success' && payload.output.startsWith('[DRY RUN]');
      if (!ok) return finish(`unexpected result ${JSON.stringify(payload)}`);
      socket.send(JSON.stringify({ type: 'command.result.saved', payload: { commandId: payload.commandId } }));
      if (starts === 1) {
        const saved = readFileSync(join(folder, 'pc.json'), 'utf8');
        if (!saved.includes('pc-smoke')) return finish('it did not save its secret');
        if (saved.includes(SECRET)) return finish('it saved its secret unencrypted');
        const first = agent;
        first.removeAllListeners('exit');
        first.once('exit', start);
        setTimeout(() => first.kill(), 300); // time to note that its result arrived
        return;
      }
      finish(enrolled === 1 ? undefined : `it set itself up ${enrolled} times`);
    }
  });
});

http.listen(0, '127.0.0.1', () => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, 'config.json'),
    JSON.stringify({ serverUrl: `http://127.0.0.1:${http.address().port}`, name: 'Smoke PC', dryRun: true }),
  );
  start();
});

function start() {
  if (done) return;
  starts++;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('RAIKO_') && key !== 'XDG_CONFIG_HOME'),
  );
  agent = spawn(command, [...args, '--background'], {
    env: { ...env, HOME: home, APPDATA: home },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  agent.stdout.on('data', (chunk) => (output += chunk));
  agent.stderr.on('data', (chunk) => (output += chunk));
  agent.on('error', (error) => finish(`could not start it: ${error.message}`));
  agent.on('exit', (code) => finish(`it exited with code ${code}`));
}
