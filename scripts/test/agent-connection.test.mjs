import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { WebSocketServer } from 'ws';

import { createAgentConnection, reconnectDelay } from '../../tools/agent-connection.mjs';
import { openJournal } from '../../tools/command-journal.mjs';

const quiet = { log() {}, warn() {}, error() {} };

async function until(check, what) {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** A server that can go away and come back on the same port, and records what it gets. */
async function fakeServer(t) {
  const received = [];
  let wss;
  let port = 0;
  let client;

  async function up() {
    wss = new WebSocketServer({ host: '127.0.0.1', port });
    await new Promise((resolve) => wss.once('listening', resolve));
    port = wss.address().port;
    wss.on('connection', (socket) => {
      client = socket;
      socket.on('message', (raw) => {
        const message = JSON.parse(raw.toString());
        received.push(message);
        if (message.type === 'agent.register') reply('ack', { message: 'registered' });
      });
    });
  }
  async function down() {
    for (const socket of wss.clients) socket.terminate();
    await new Promise((resolve) => wss.close(resolve));
  }
  function reply(type, payload) {
    client.send(JSON.stringify({ type, payload }));
  }
  await up();
  t.after(down);
  return {
    up,
    down,
    reply,
    url: () => `ws://127.0.0.1:${port}`,
    close: (code, reason) => client.close(code, reason),
    of: (type) => received.filter((message) => message.type === type).map((message) => message.payload),
  };
}

function startAgent(t, server, { run, journal = openJournal(null), ...options }) {
  const connection = createAgentConnection({
    url: server.url(),
    headers: () => ({}),
    registration: { agentId: 'pc-1' },
    run,
    journal,
    log: quiet,
    delay: () => 10,
    ...options,
  });
  connection.start();
  t.after(() => connection.stop());
  return connection;
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'raiko-journal-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

describe('agent reconnects', () => {
  it('[SP05-C05] waits longer after each failed try, up to a limit', () => {
    const full = [0, 1, 2, 3, 4, 5, 50].map((attempt) => reconnectDelay(attempt, { random: () => 0 }));
    assert.deepEqual(full, [1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    assert.equal(reconnectDelay(5, { random: () => 1 }), 15000);
  });

  it('[SP05-C05] starts the wait over once it is registered again', async (t) => {
    const server = await fakeServer(t);
    const attempts = [];
    startAgent(t, server, {
      run: async () => ({ status: 'success', output: '' }),
      delay: (attempt) => {
        attempts.push(attempt);
        return 10;
      },
    });
    await until(() => server.of('agent.register').length === 1, 'it registered');
    await server.down();
    await until(() => attempts.length >= 3, 'it failed a few times');
    assert.deepEqual(attempts.slice(0, 3), [0, 1, 2]);

    await server.up();
    await until(() => server.of('agent.register').length === 2, 'it registered again');
    const before = attempts.length;
    await new Promise((resolve) => setTimeout(resolve, 50)); // let the answer arrive
    server.close(1012, 'restarting');
    await until(() => attempts.length > before, 'it noticed the second drop');
    assert.equal(attempts[before], 0);
  });

  it('[SP05-C05] sends a result after the server is back, until the server has it', async (t) => {
    const server = await fakeServer(t);
    let release;
    let runs = 0;
    startAgent(t, server, {
      run: () => {
        runs += 1;
        return new Promise((resolve) => (release = resolve));
      },
    });
    await until(() => server.of('agent.register').length === 1, 'it registered');
    server.reply('command.dispatch', { commandId: 'c1', action: 'lock' });
    await until(() => server.of('command.received').length === 1, 'it confirmed the command');

    await server.down();
    release({ status: 'success', output: 'Locked.' });
    await server.up();
    await until(() => server.of('command.result').length === 1, 'the result arrived');
    assert.equal(server.of('command.result')[0].output, 'Locked.');
    assert.equal(server.of('command.result')[0].agentId, 'pc-1');

    // Not confirmed yet, so it is sent again. After that, never.
    server.close(1012, 'restarting');
    await until(() => server.of('command.result').length === 2, 'the result was repeated');
    server.reply('command.result.saved', { commandId: 'c1' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    server.close(1012, 'restarting');
    await until(() => server.of('agent.register').length === 4, 'it registered again');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(server.of('command.result').length, 2);
    assert.equal(runs, 1);
  });

  it('[SP05-C05] runs a repeated command once and repeats only its answer', async (t) => {
    const server = await fakeServer(t);
    let runs = 0;
    startAgent(t, server, {
      run: async () => {
        runs += 1;
        return { status: 'success', output: 'Locked.' };
      },
    });
    await until(() => server.of('agent.register').length === 1, 'it registered');
    server.reply('command.dispatch', { commandId: 'c1', action: 'lock' });
    await until(() => server.of('command.result').length === 1, 'it answered');
    server.reply('command.dispatch', { commandId: 'c1', action: 'lock' });
    await until(() => server.of('command.result').length === 2, 'it answered again');
    assert.equal(server.of('command.received').length, 2);
    assert.equal(runs, 1);
  });

  it('[SP05-C05] drops a connection the server no longer answers on', async (t) => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0, autoPong: false });
    await new Promise((resolve) => wss.once('listening', resolve));
    let connections = 0;
    wss.on('connection', () => (connections += 1));
    t.after(() => {
      for (const socket of wss.clients) socket.terminate();
      wss.close();
    });
    startAgent(t, { url: () => `ws://127.0.0.1:${wss.address().port}` }, { run: async () => {}, heartbeatMs: 20 });
    await until(() => connections >= 2, 'it connected again');
  });
});

describe('command journal', () => {
  it('[SP05-C05] a restart command that comes again after the reboot does not restart the PC again', (t) => {
    const file = join(tempDir(t), 'state', 'commands.json');
    const before = openJournal(file, { now: () => 1_000 });
    assert.equal(before.accept('c1', 'restart'), true);
    // The PC goes down here, before the command could report back.

    const after = openJournal(file, { now: () => 60_000, bootedAt: 50_000 });
    assert.equal(after.accept('c1', 'restart'), false);
    const [result] = after.results();
    assert.equal(result.status, 'success');
    assert.equal(result.action, 'restart');
    after.saved('c1');
    assert.deepEqual(openJournal(file, { now: () => 61_000 }).results(), []);
  });

  it('[SP05-C05] a command cut short by a crash of the agent is reported as failed', (t) => {
    const file = join(tempDir(t), 'commands.json');
    openJournal(file, { now: () => 60_000 }).accept('c1', 'sleep');
    const [result] = openJournal(file, { now: () => 61_000, bootedAt: 1_000 }).results();
    assert.equal(result.status, 'failed');
  });

  it('[SP05-C05] a damaged file starts a new list, and old commands are forgotten', (t) => {
    const file = join(tempDir(t), 'commands.json');
    writeFileSync(file, '[["c0",{"act');
    const journal = openJournal(file, { now: () => 1_000 });
    assert.equal(journal.accept('c1', 'lock'), true);
    openJournal(file, { now: () => 1_000 + 25 * 60 * 60_000 });
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), []);
  });
});
