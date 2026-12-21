import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { WebSocketServer } from 'ws';

import { createAgent } from '../../tools/agent.mjs';
import { startAgentPage } from '../../tools/agent-page.mjs';
import { macAddress } from '../../tools/agent-platform.mjs';
import { openJournal } from '../../tools/command-journal.mjs';
import { dpapiBox, machineBox, openSecrets, SecretLost } from '../../tools/pc-secrets.mjs';
import { serverAddress } from '../../tools/server-address.mjs';

const quiet = { log() {}, warn() {}, error() {} };

async function until(check, what) {
  const deadline = Date.now() + 5_000;
  while (!check()) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function tempFile(t, name) {
  const folder = mkdtempSync(join(tmpdir(), 'raiko-setup-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return join(folder, name);
}

/** The server's side of setting up a PC, with switches for what can go wrong. */
async function fakeServer(t) {
  const known = new Map(); // credential -> { agentId, owned }
  const sockets = new Map();
  const seen = { enrolled: 0, codes: 0 };
  const server = { seen, known, apiDown: false, blockSockets: false, codeLifeMs: 600_000 };

  const pcOf = (request) => known.get((request.headers.authorization ?? '').replace('Bearer ', ''));
  const http = createServer((request, response) => {
    const reply = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (server.apiDown) return reply(500, { error: 'Something went wrong on the RAIKO server.' });
    if (request.url === '/api/agents/enroll') {
      const agentId = `pc-${++seen.enrolled}`;
      const credential = `raiko_pc_secret-${seen.enrolled}`;
      known.set(credential, { agentId, owned: false });
      return reply(201, { agentId, credential });
    }
    const pc = pcOf(request);
    if (!pc) return reply(401, { error: 'Your sign-in has ended. Sign in again.' });
    if (pc.owned) return reply(200, { agentId: pc.agentId, owned: true });
    seen.codes++;
    return reply(201, {
      agentId: pc.agentId,
      owned: false,
      code: `CODE-${seen.codes}`,
      expiresAt: new Date(Date.now() + server.codeLifeMs).toISOString(),
    });
  });
  const wss = new WebSocketServer({ noServer: true });
  http.on('upgrade', (request, socket, head) => {
    const pc = pcOf(request);
    if (!pc || server.blockSockets) {
      socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      ws.on('message', (raw) => {
        const { type, payload } = JSON.parse(raw.toString());
        if (type !== 'agent.register') return;
        assert.equal(payload.agentId, pc.agentId);
        sockets.set(pc.agentId, ws);
        ws.send(JSON.stringify({ type: 'ack', payload: { message: 'registered' } }));
        ws.send(JSON.stringify({ type: 'agent.status', payload: { owned: pc.owned } }));
      });
    });
  });
  await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const client of wss.clients) client.terminate();
    http.closeAllConnections();
    http.close();
  });

  server.address = serverAddress(`http://127.0.0.1:${http.address().port}`);
  server.claim = (agentId) => {
    for (const pc of known.values()) if (pc.agentId === agentId) pc.owned = true;
    sockets.get(agentId).send(JSON.stringify({ type: 'agent.status', payload: { owned: true } }));
  };
  server.remove = (agentId) => {
    for (const [credential, pc] of known) if (pc.agentId === agentId) known.delete(credential);
    sockets.get(agentId).close(4001, 'removed');
  };
  server.drop = (agentId) => sockets.get(agentId).terminate();
  return server;
}

function startAgent(t, server, file) {
  const states = [];
  const agent = createAgent({
    server: server.address,
    secrets: openSecrets(file, { box: machineBox('this-pc') }),
    registration: { name: 'Laptop', platform: 'linux', supportedCommands: ['lock'] },
    run: async () => ({ status: 'success', output: '' }),
    journal: openJournal(null),
    onState: (state) => states.push(state),
    log: quiet,
    delay: () => 10,
    codeRetryMs: 20,
  });
  void agent.start();
  t.after(() => agent.stop());
  return { agent, states, now: () => states.at(-1) };
}

describe('the agent sets itself up', () => {
  it('[SP04-C10] first start: enrolls, shows a code, and says when the PC is on an account', async (t) => {
    const server = await fakeServer(t);
    const pc = startAgent(t, server, tempFile(t, 'pc.json'));
    await until(() => pc.now()?.phase === 'add', 'a code is shown');
    assert.equal(pc.now().code, 'CODE-1');
    server.claim('pc-1');
    await until(() => pc.now().phase === 'ready', 'it is ready');
    assert.equal(server.seen.enrolled, 1);
  });

  it('[SP04-C10] later starts use the saved secret, and a PC on an account shows no code', async (t) => {
    const server = await fakeServer(t);
    const file = tempFile(t, 'pc.json');
    const first = startAgent(t, server, file);
    await until(() => first.now()?.phase === 'add', 'a code is shown');
    server.claim('pc-1');
    first.agent.stop();

    const second = startAgent(t, server, file);
    await until(() => second.now()?.phase === 'ready', 'it is ready');
    assert.equal(server.seen.enrolled, 1);
    assert.equal(server.seen.codes, 1);
  });

  it('[SP04-C10] the code on screen is renewed before it ends', async (t) => {
    const server = await fakeServer(t);
    server.codeLifeMs = 100;
    const pc = startAgent(t, server, tempFile(t, 'pc.json'));
    await until(() => pc.now()?.code === 'CODE-2', 'a second code is shown');
    server.claim('pc-1');
    await until(() => pc.now().phase === 'ready', 'it is ready');
  });

  it('[SP04-C10] a PC its owner removes can be added again, connected or not', async (t) => {
    const server = await fakeServer(t);
    const file = tempFile(t, 'pc.json');
    const pc = startAgent(t, server, file);
    await until(() => pc.now()?.phase === 'add', 'a code is shown');
    server.claim('pc-1');
    await until(() => pc.now().phase === 'ready', 'it is ready');
    server.remove('pc-1');
    await until(() => pc.now().phase === 'add', 'a new code is shown');
    assert.equal(server.seen.enrolled, 2);

    pc.agent.stop();
    server.known.clear(); // removed while the PC was off
    const later = startAgent(t, server, file);
    await until(() => later.now()?.phase === 'add', 'a new code is shown');
    assert.equal(server.seen.enrolled, 3);
  });

  it('[SP04-C10] an outage never costs the PC its secret', async (t) => {
    const server = await fakeServer(t);
    const pc = startAgent(t, server, tempFile(t, 'pc.json'));
    await until(() => pc.now()?.phase === 'add', 'a code is shown');
    server.claim('pc-1');
    await until(() => pc.now().phase === 'ready', 'it is ready');

    // Something in front of the server refuses, but the API still knows the PC; then the API fails too.
    for (const apiDown of [false, true]) {
      server.blockSockets = true;
      server.apiDown = apiDown;
      const before = pc.states.length;
      server.drop('pc-1');
      await until(() => pc.states.slice(before).filter((s) => s.phase === 'offline').length > 3, 'it tried a few times');
      server.blockSockets = false;
      server.apiDown = false;
      await until(() => pc.now().phase === 'ready', 'it is ready again');
    }
    assert.equal(server.seen.enrolled, 1);
  });
});

describe("the PC's saved secret", () => {
  it('[SP04-C10] is encrypted in the file, and a copy of the file is useless on another PC', async (t) => {
    const file = tempFile(t, 'pc.json');
    const secrets = openSecrets(file, { box: machineBox('this-pc') });
    await secrets.save('https://a', { agentId: 'pc-1', credential: 'raiko_pc_top-secret' });
    await secrets.save('https://b', { agentId: 'pc-2', credential: 'raiko_pc_other' });

    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes('top-secret'));
    assert.ok(!text.includes(Buffer.from('raiko_pc_top-secret').toString('base64').slice(0, 20)));
    if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal((await secrets.load('https://a')).credential, 'raiko_pc_top-secret');
    assert.equal(await openSecrets(file, { box: machineBox('other-pc') }).load('https://a'), null);

    secrets.forget('https://a');
    assert.equal(await secrets.load('https://a'), null);
    assert.equal((await secrets.load('https://b')).agentId, 'pc-2');
  });

  it('[SP04-C10] a failure that may pass is an error, not a lost secret', async (t) => {
    const file = tempFile(t, 'pc.json');
    const box = (open) => ({ seal: async (text) => `sealed:${text.length}`, open });
    await openSecrets(file, { box: box() }).save('https://a', { agentId: 'pc-1', credential: 'x' });
    const busy = openSecrets(file, { box: box(async () => { throw new Error('PowerShell did not start'); }) });
    await assert.rejects(busy.load('https://a'), /did not start/);
    const lost = openSecrets(file, { box: box(async () => { throw new SecretLost(); }) });
    assert.equal(await lost.load('https://a'), null);
  });

  it('[SP04-C10] a damaged file means adding the PC again, not a crash', async (t) => {
    const file = tempFile(t, 'pc.json');
    writeFileSync(file, '{"https://a": {"agen');
    const secrets = openSecrets(file, { box: machineBox('this-pc') });
    assert.equal(await secrets.load('https://a'), null);
    await secrets.save('https://a', { agentId: 'pc-1', credential: 'x' });
    assert.equal((await secrets.load('https://a')).agentId, 'pc-1');
    assert.ok(!existsSync(`${file}.new`));
  });

  it('[SP04-C10] Windows encrypts it for this Windows account', { skip: process.platform !== 'win32' }, async () => {
    const box = dpapiBox();
    const sealed = await box.seal('raiko_pc_é-secret');
    assert.ok(!Buffer.from(sealed, 'base64').toString('latin1').includes('secret'));
    assert.equal(await box.open(sealed), 'raiko_pc_é-secret');
    await assert.rejects(box.open('bm90IGEgc2VjcmV0'), SecretLost);
  });
});

describe("the agent's page", () => {
  it('[SP04-C10] answers only with its key, and only as 127.0.0.1', async (t) => {
    let quits = 0;
    const page = await startAgentPage({
      getState: () => ({ phase: 'add', code: 'ABCD-EF23' }),
      actions: { quit: () => void quits++ },
    });
    t.after(page.close);
    const { origin, port } = new URL(page.url);

    const html = await fetch(page.url);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-security-policy'), /frame-ancestors 'none'/);
    assert.equal((await (await fetch(`${page.url}state`)).json()).code, 'ABCD-EF23');

    assert.equal((await fetch(`${origin}/state`)).status, 404);
    assert.equal((await fetch(`${origin}/guess/state`)).status, 404);
    assert.equal((await fetch(`http://localhost:${port}${new URL(page.url).pathname}state`)).status, 404);
    assert.equal((await fetch(`${origin}/guess/quit`, { method: 'POST' })).status, 404);
    assert.equal((await fetch(`${page.url}quit`)).status, 404);
    assert.equal((await fetch(`${page.url}constructor`, { method: 'POST' })).status, 404);
    assert.equal(quits, 0);
    assert.equal((await fetch(`${page.url}quit`, { method: 'POST' })).status, 200);
    assert.equal(quits, 1);
  });

  it('[SP04-C10] the wake-up address is that of a real network card', () => {
    const v4 = (mac, internal = false) => [{ family: 'IPv4', internal, mac }];
    assert.equal(
      macAddress({ lo: v4('00:00:00:00:00:00', true), docker0: v4('02:42:00:00:00:01'), wlp2s0: v4('aa:bb:cc:dd:ee:ff') }),
      'AA:BB:CC:DD:EE:FF',
    );
    assert.equal(macAddress({ 'vEthernet (WSL)': v4('00:15:5d:00:00:01') }), undefined);
  });
});
