import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { claimCodeUrl, claimQrPayload, minutesLeft, requestClaimCode } from '../../tools/claim.mjs';

function reply(status, body) {
  return { status, json: async () => body };
}

describe('agent claim code', () => {
  it('[SP04-C06] asks the backend that its WebSocket URL points at', () => {
    assert.equal(
      claimCodeUrl('ws://192.168.1.121:8080/ws', 'agent-laptop-01'),
      'http://192.168.1.121:8080/api/agents/agent-laptop-01/claim-code',
    );
    assert.equal(
      claimCodeUrl('wss://raiko.example.com/ws?x=1', 'pc 1'),
      'https://raiko.example.com/api/agents/pc%201/claim-code',
    );
  });

  it('[SP04-C06] the QR code carries the one-time code and never the token', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return reply(201, { code: 'ABCD-EF23', expiresAt: '2026-12-21T10:10:00.000Z', owned: false });
    };
    const issued = await requestClaimCode({
      backendWsUrl: 'ws://host:8080/ws',
      token: 'operator-secret',
      agentId: 'pc-1',
      fetchImpl,
    });

    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers['x-raiko-token'], 'operator-secret');
    const payload = claimQrPayload(issued.code);
    assert.equal(payload, 'raiko://claim?code=ABCD-EF23');
    assert.ok(!payload.includes('operator-secret'));
    assert.equal(minutesLeft(issued.expiresAt, Date.parse('2026-12-21T10:00:30.000Z')), 10);
  });

  it("[SP04-C06] a refusal comes back as the server's reason", async () => {
    await assert.rejects(
      requestClaimCode({
        backendWsUrl: 'ws://host:8080/ws',
        token: 't',
        agentId: 'pc-1',
        fetchImpl: async () => reply(404, { message: 'Agent pc-1 not found.' }),
      }),
      /Could not get a claim code: Agent pc-1 not found\./,
    );
  });
});
