import assert from "node:assert/strict";
import test from "node:test";
import WebSocket from "ws";
import {
  AgentCommand,
  ClientEventType,
  ServerEventType,
  type AgentSummary,
  type CommandDispatchPayload,
  type DeviceStatePayload,
  type ErrorPayload,
} from "@raiko/shared-types";
import { PC_NOT_FOUND } from "./errors.js";
import { startTestServer } from "./test-server.js";

/** Two accounts, each with one PC online. */
async function start() {
  const server = await startTestServer();
  const alice = await server.account("alice");
  const bob = await server.account("bob");
  const aliceCredential = await server.addAgent("pc-alice", "alice");
  const bobCredential = await server.addAgent("pc-bob", "bob");
  return {
    ...server,
    alice,
    bob,
    aliceCredential,
    bobCredential,
    aliceAgent: await server.connectAgent(aliceCredential),
    bobAgent: await server.connectAgent(bobCredential),
  };
}

const pause = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms));

function lockCommand(commandId: string, targetAgentId: string) {
  return { commandId, sourceDeviceId: "phone", targetAgentId, action: AgentCommand.Lock };
}

test("[SP04-C04] a user lists and commands only their own agents", async () => {
  const server = await start();
  try {
    const listed = await server.app.inject({ method: "GET", url: "/api/agents", headers: server.alice.headers });
    assert.equal(listed.statusCode, 200);
    assert.deepEqual(
      (listed.json() as { agents: AgentSummary[] }).agents.map((agent) => agent.id),
      ["pc-alice"],
    );

    // Alice's phone gets a snapshot with her PC and nobody else's.
    const phone = await server.connectPhone(server.alice.jwt, "phone-alice");
    const state = await phone.next<DeviceStatePayload>(ServerEventType.DeviceState);
    assert.deepEqual(state.agents.map((agent) => agent.id), ["pc-alice"]);
    assert.deepEqual(state.devices.map((device) => device.id), ["phone-alice"]);

    // Her command reaches her PC.
    const sent = await server.app.inject({
      method: "POST",
      url: "/api/commands",
      headers: server.alice.headers,
      payload: lockCommand("cmd-alice-1", "pc-alice"),
    });
    assert.equal(sent.statusCode, 202);
    await server.aliceAgent.next<CommandDispatchPayload>(ServerEventType.CommandDispatch);

    const history = await server.app.inject({ method: "GET", url: "/api/commands", headers: server.bob.headers });
    assert.deepEqual((history.json() as { commands: unknown[] }).commands, []);
  } finally {
    await server.close();
  }
});

test("[SP04-C04] another user's agent ID returns 404 over REST and the WebSocket", async () => {
  const server = await start();
  try {
    const { headers } = server.alice;
    const sent = await server.app.inject({
      method: "POST",
      url: "/api/commands",
      headers,
      payload: lockCommand("cmd-steal", "pc-bob"),
    });
    assert.equal(sent.statusCode, 404);
    assert.equal((sent.json() as { message: string }).message, PC_NOT_FOUND);

    const status = await server.app.inject({ method: "GET", url: "/api/devices/pc-bob/status", headers });
    assert.equal(status.statusCode, 404);
    const renamed = await server.app.inject({
      method: "PATCH",
      url: "/api/devices/pc-bob/name",
      headers,
      payload: { name: "mine now" },
    });
    assert.equal(renamed.statusCode, 404);
    const removed = await server.app.inject({ method: "DELETE", url: "/api/devices/pc-bob", headers });
    assert.equal(removed.statusCode, 404);
    assert.equal(await server.owner("pc-bob"), "bob");

    // The same command over the WebSocket is refused, and Bob's PC hears nothing.
    const phone = await server.connect(server.alice.jwt);
    phone.send(ClientEventType.CommandSend, lockCommand("cmd-steal-ws", "pc-bob"));
    assert.equal((await phone.next<ErrorPayload>(ServerEventType.Error)).message, PC_NOT_FOUND);
    await pause();
    assert.deepEqual(server.bobAgent.ofType(ServerEventType.CommandDispatch), []);

    // Bob can still manage his own PC.
    const own = await server.app.inject({
      method: "GET",
      url: "/api/devices/pc-bob/status",
      headers: server.bob.headers,
    });
    assert.equal(own.statusCode, 200);
  } finally {
    await server.close();
  }
});

test("[SP04-C04] heartbeats keep the owner, and only for the PC that sends them", async () => {
  const server = await start();
  try {
    const heartbeat = { clientId: "pc-alice", status: "online", sentAt: "2030-01-01T00:00:00.000Z" };
    server.bobAgent.send(ClientEventType.Heartbeat, heartbeat);
    await pause();
    assert.notEqual(server.modules.registry.getAgent("pc-alice")?.lastSeenAt, heartbeat.sentAt);

    server.aliceAgent.send(ClientEventType.Heartbeat, heartbeat);
    await pause();
    assert.equal(server.modules.registry.getAgent("pc-alice")?.lastSeenAt, heartbeat.sentAt);
    assert.equal(await server.owner("pc-alice"), "alice");

    // Coming back after a lost connection keeps the owner too.
    server.aliceAgent.socket.terminate();
    await server.connectAgent(server.aliceCredential);
    assert.equal(await server.owner("pc-alice"), "alice");
  } finally {
    await server.close();
  }
});

test("[SP04-C09] a PC speaks only for itself, whatever ID it sends", async () => {
  const server = await start();
  try {
    // Bob's PC claims to be Alice's.
    const intruder = await server.connectAgent(server.bobCredential, { agentId: "pc-alice", name: "pc-alice" });
    assert.equal(server.aliceAgent.socket.readyState, WebSocket.OPEN);

    const phone = await server.connectPhone(server.alice.jwt, "phone-alice");
    phone.send(ClientEventType.CommandSend, lockCommand("cmd-1", "pc-alice"));
    await server.aliceAgent.next(ServerEventType.CommandDispatch);
    assert.deepEqual(intruder.ofType(ServerEventType.CommandDispatch), []);

    // It cannot answer for her PC either.
    const result = { commandId: "cmd-1", agentId: "pc-alice", action: AgentCommand.Lock, status: "failed", output: "no" };
    intruder.send(ClientEventType.CommandResult, { ...result, completedAt: new Date().toISOString() });
    await pause();
    const [command] = await server.modules.commands.list("alice");
    assert.equal(command?.status, "pending");
    assert.deepEqual(phone.ofType(ServerEventType.CommandResult), []);

    // And a PC cannot send commands or register as a phone.
    intruder.send(ClientEventType.CommandSend, lockCommand("cmd-2", "pc-bob"));
    await intruder.next(ServerEventType.Error);
    assert.equal((await server.modules.commands.list("bob")).length, 0);
  } finally {
    await server.close();
  }
});

test("[SP04-C09] a phone cannot take a PC's ID or another account's phone", async () => {
  const server = await start();
  try {
    const { agentId } = (
      await server.app.inject({ method: "POST", url: "/api/agents/enroll", payload: { name: "Desk", platform: "linux" } })
    ).json() as { agentId: string };
    const phone = await server.connectPhone(server.bob.jwt, "phone-bob");

    for (const deviceId of [agentId, "phone-bob"]) {
      const thief = await server.connect(server.alice.jwt);
      thief.send(ClientEventType.DeviceRegister, { deviceId, name: "x", platform: "android", kind: "mobile" });
      assert.match((await thief.next<ErrorPayload>(ServerEventType.Error)).message, /in use by another account/);
    }
    assert.equal(phone.socket.readyState, WebSocket.OPEN);
  } finally {
    await server.close();
  }
});
