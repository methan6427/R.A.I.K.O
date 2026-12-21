import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { claimQrPayload, enroll, requestClaimCode } from '../../tools/claim.mjs';
import { serverAddress } from '../../tools/server-address.mjs';

function answering(status, body, calls = []) {
  return async (url, init) => {
    calls.push({ url, init });
    return { status, ok: status < 300, json: async () => body };
  };
}

describe('agent claim code', () => {
  it('[SP04-C10] one server address is enough, and the internet needs https', () => {
    assert.deepEqual(serverAddress('raiko.example.com'), {
      origin: 'https://raiko.example.com',
      ws: 'wss://raiko.example.com/ws',
    });
    assert.equal(serverAddress(' https://raiko.example.com/ws ').origin, 'https://raiko.example.com');
    assert.equal(serverAddress('ws://192.168.1.121:8080/ws').ws, 'ws://192.168.1.121:8080/ws');
    assert.equal(serverAddress('http://localhost:8080').ws, 'ws://localhost:8080/ws');
    for (const address of ['http://raiko.example.com', 'ws://8.8.8.8/ws', 'http://172.32.0.1', 'http://10.evil.com']) {
      assert.throws(() => serverAddress(address), /must start with https/, address);
    }
    for (const address of ['', 'ftp://raiko.example.com', 'file:///etc/passwd']) {
      assert.throws(() => serverAddress(address), /isn't a server address/, address);
    }
  });

  it('[SP04-C10] a new PC enrolls with only its name, and asks for a code with its own secret', async () => {
    const calls = [];
    await enroll({
      origin: 'http://host:8080',
      name: 'Laptop',
      platform: 'linux',
      fetchImpl: answering(201, { agentId: 'pc-1', credential: 'secret' }, calls),
    });
    const issued = await requestClaimCode({
      origin: 'http://host:8080',
      credential: 'secret',
      fetchImpl: answering(201, { owned: false, code: 'ABCD-EF23', expiresAt: '2026-12-21T10:10:00.000Z' }, calls),
    });

    assert.equal(calls[0].url, 'http://host:8080/api/agents/enroll');
    assert.deepEqual(JSON.parse(calls[0].init.body), { name: 'Laptop', platform: 'linux' });
    assert.equal(calls[0].init.headers.authorization, undefined);
    assert.equal(calls[1].url, 'http://host:8080/api/agents/claim-code');
    assert.equal(calls[1].init.headers.authorization, 'Bearer secret');
    assert.equal(issued.code, 'ABCD-EF23');
  });

  it('[SP04-C06] the QR code carries the one-time code and nothing else', () => {
    assert.equal(claimQrPayload('ABCD-EF23'), 'raiko://claim?code=ABCD-EF23');
  });

  it("[SP04-C06] a refusal comes back as the server's reason", async () => {
    await assert.rejects(
      requestClaimCode({
        origin: 'http://host:8080',
        credential: 'secret',
        fetchImpl: answering(429, { error: 'Too many requests. Try again in 2 minutes.', retryAfterSeconds: 90 }),
      }),
      { status: 429, message: 'Too many requests. Try again in 2 minutes.', retryAfterSeconds: 90 },
    );
  });
});
