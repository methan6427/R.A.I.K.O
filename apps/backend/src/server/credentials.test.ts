import assert from "node:assert/strict";
import test from "node:test";
import WebSocket from "ws";
import { ServerEventType, type AgentSummary, type DeviceStatePayload } from "@raiko/shared-types";
import { hashAgentCredential, isAgentId } from "../modules/devices/agent-credential.js";
import { NOT_SIGNED_IN, SERVER_FAILED } from "./errors.js";
import { bearer, startTestServer, until } from "./test-server.js";

test("[SP04-C09] a new PC enrolls by itself, and only a hash of its secret is stored", async () => {
  const server = await startTestServer();
  try {
    const enroll = () =>
      server.app.inject({ method: "POST", url: "/api/agents/enroll", payload: { name: " Desk PC ", platform: "linux" } });
    const enrolled = await enroll();
    assert.equal(enrolled.statusCode, 201);
    const { agentId, credential } = enrolled.json() as { agentId: string; credential: string };
    assert.ok(isAgentId(agentId));
    assert.match(credential, /^raiko_pc_[\w-]{43}$/);
    assert.notEqual((await enroll()).json().credential, credential);

    const stored = await server.database.query(`SELECT * FROM agents WHERE id = $1`, [agentId]);
    assert.equal(stored.rows[0]?.name, "Desk PC");
    assert.equal(stored.rows[0]?.user_id, null);
    assert.equal(stored.rows[0]?.credential_hash, hashAgentCredential(credential));
    assert.ok(!JSON.stringify(stored.rows[0]).includes(credential));

    const agent = await server.connectAgent(credential);
    assert.deepEqual(agent.ofType(ServerEventType.AgentStatus), [{ owned: false }]);
    assert.ok(server.modules.registry.getAgent(agentId));
  } finally {
    await server.close();
  }
});

test("[SP04-C09] nothing but a sign-in or a PC's own secret gets in", async () => {
  const server = await startTestServer();
  try {
    const alice = await server.account("alice");
    const credential = await server.addAgent("pc-alice", "alice");

    // Not in the address and not in the old header: only Authorization counts.
    const attempts = [
      () => server.open(`${server.url}?token=${encodeURIComponent(alice.jwt)}`, {}),
      () => server.open(server.url, { headers: { "x-raiko-token": alice.jwt } }),
      () => server.connect("integration-secret"),
      () => server.connect("raiko_pc_guess"),
      () => server.open(server.url, {}),
    ];
    for (const attempt of attempts) {
      await assert.rejects(attempt, /401/);
    }

    for (const headers of [{}, { "x-raiko-token": alice.jwt }, bearer("integration-secret"), bearer(credential)]) {
      const refused = await server.app.inject({ method: "GET", url: "/api/agents", headers });
      assert.equal(refused.statusCode, 401);
      assert.deepEqual(refused.json(), { error: NOT_SIGNED_IN });
    }
  } finally {
    await server.close();
  }
});

test("[SP04-C09] removing a PC ends its secret and its connection", async () => {
  const server = await startTestServer();
  try {
    const alice = await server.account("alice");
    const credential = await server.addAgent("pc-alice", "alice");
    const agent = await server.connectAgent(credential);

    const removed = await server.app.inject({ method: "DELETE", url: "/api/devices/pc-alice", headers: alice.headers });
    assert.equal(removed.statusCode, 200);
    await until(() => agent.socket.readyState === WebSocket.CLOSED, "the PC is disconnected");
    assert.equal(agent.closeCode, 4001);
    await assert.rejects(server.connect(credential), /401/);
  } finally {
    await server.close();
  }
});

test("[SP04-C09] a PC that is off stays in the list, and keeps the name it was given", async () => {
  const server = await startTestServer();
  try {
    const alice = await server.account("alice");
    const credential = await server.addAgent("pc-alice", "alice", "DESKTOP-4F2");
    const agent = await server.connectAgent(credential);
    const phone = await server.connectPhone(alice.jwt, "phone-alice");
    const renamed = await server.app.inject({
      method: "PATCH",
      url: "/api/devices/pc-alice/name",
      headers: alice.headers,
      payload: { name: "Studio" },
    });
    assert.equal(renamed.statusCode, 200);

    const list = async () =>
      ((await server.app.inject({ method: "GET", url: "/api/agents", headers: alice.headers })).json() as {
        agents: AgentSummary[];
      }).agents.map(({ name, status }) => ({ name, status }));
    assert.deepEqual(await list(), [{ name: "Studio", status: "online" }]);

    agent.socket.terminate();
    await phone.next<DeviceStatePayload>(ServerEventType.DeviceState, (state) => state.agents[0]?.status === "offline");
    assert.deepEqual(await list(), [{ name: "Studio", status: "offline" }]);

    await server.connectAgent(credential, { name: "DESKTOP-4F2" });
    assert.deepEqual(await list(), [{ name: "Studio", status: "online" }]);
  } finally {
    await server.close();
  }
});

test("[SP04-C09] when the database is down a PC is not told that its secret is wrong", async () => {
  const server = await startTestServer();
  try {
    const credential = await server.addAgent("pc-alice", null);
    const query = server.database.query;
    server.database.query = async () => {
      throw new Error("connection refused");
    };
    await assert.rejects(server.connect(credential), /500/);
    const refused = await server.app.inject({
      method: "POST",
      url: "/api/agents/claim-code",
      headers: bearer(credential),
    });
    server.database.query = query;
    assert.equal(refused.statusCode, 500);
    assert.deepEqual(refused.json(), { error: SERVER_FAILED });
  } finally {
    await server.close();
  }
});
