import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import WebSocket, { type RawData } from "ws";
import {
  AgentCommand,
  ClientEventType,
  ServerEventType,
  type AgentSummary,
  type DeviceStatePayload,
  type ErrorPayload,
  type RaikoEnvelope,
} from "@raiko/shared-types";
import type { BackendConfig } from "../config/env.js";
import { Logger } from "../core/logger.js";
import { createInMemoryDatabase } from "../database/test-database.js";
import { generateJWT } from "../utils/jwt.js";
import type { Mailer } from "../utils/email.js";
import { createApp } from "./create-app.js";

process.env.JWT_SECRET = "test-secret-for-sp04-c04";

const OPERATOR_TOKEN = "integration-secret";

const config: BackendConfig = {
  environment: "test",
  host: "127.0.0.1",
  port: 0,
  authToken: OPERATOR_TOKEN,
  activityLimit: 50,
  commandLimit: 50,
  logLevel: "error",
  runMigrations: true,
  database: { url: "postgres://raiko:test@localhost:5432/raiko_test", sslMode: "disable" },
  bootstrapUser: { id: "operator-admin", email: "admin@raiko.local", displayName: "R.A.I.K.O Operator" },
  tts: { piperPath: "/usr/bin/piper", voicesDir: "/tmp/piper-voices" },
};

const silentMailer: Mailer = {
  async sendVerificationEmail() {},
  async sendAPIKeyEmail() {},
};

interface Account {
  id: string;
  jwt: string;
  apiKey: string;
}

/** Two accounts, each with one Windows agent online, and a listening server. */
async function start() {
  const logger = new Logger("test", { minLevel: "error", sink: () => {} });
  const database = createInMemoryDatabase(logger);
  const bundle = await createApp(config, { logger, database, mailer: silentMailer });
  bundle.attachGateway();
  await bundle.app.listen({ host: "127.0.0.1", port: 0 });
  const port = (bundle.app.server.address() as AddressInfo).port;
  const sockets: WebSocket[] = [];

  async function account(id: string): Promise<Account> {
    const email = `${id}@raiko.local`;
    const apiKey = `sk_test_${id}`;
    await database.query(
      `INSERT INTO users (id, email, display_name, password_hash, email_verified) VALUES ($1, $2, $3, 'x', TRUE)`,
      [id, email, id],
    );
    await database.query(`INSERT INTO auth_keys (user_id, api_key) VALUES ($1, $2)`, [id, apiKey]);
    return { id, jwt: generateJWT(id, email, false), apiKey };
  }

  async function connect(token: string): Promise<WebSocket> {
    const socket = await new Promise<WebSocket>((resolve, reject) => {
      const candidate = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
      candidate.once("open", () => resolve(candidate));
      candidate.once("error", reject);
    });
    sockets.push(socket);
    return socket;
  }

  async function registerAgent(token: string, agentId: string): Promise<WebSocket> {
    const socket = await connect(token);
    const acked = waitFor(socket, (envelope) => envelope.type === ServerEventType.Ack);
    send(socket, ClientEventType.AgentRegister, {
      agentId,
      name: agentId,
      platform: "windows",
      supportedCommands: [AgentCommand.Lock],
    });
    await acked;
    return socket;
  }

  const alice = await account("alice");
  const bob = await account("bob");
  const aliceAgent = await registerAgent(alice.apiKey, "pc-alice");
  const bobAgent = await registerAgent(bob.apiKey, "pc-bob");

  return {
    app: bundle.app,
    database,
    alice,
    bob,
    aliceAgent,
    bobAgent,
    connect,
    async owner(agentId: string): Promise<string | null | undefined> {
      const result = await database.query<{ user_id: string | null }>(`SELECT user_id FROM agents WHERE id = $1`, [
        agentId,
      ]);
      return result.rows[0]?.user_id;
    },
    async close() {
      for (const socket of sockets) {
        socket.terminate();
      }
      await bundle.app.close();
      await database.close();
    },
  };
}

function bearer(account: Account) {
  return { authorization: `Bearer ${account.jwt}` };
}

function lockCommand(commandId: string, targetAgentId: string) {
  return { commandId, sourceDeviceId: "phone", targetAgentId, action: AgentCommand.Lock };
}

test("[SP04-C04] a user lists and commands only their own agents", async () => {
  const server = await start();
  try {
    const listed = await server.app.inject({ method: "GET", url: "/api/agents", headers: bearer(server.alice) });
    assert.equal(listed.statusCode, 200);
    assert.deepEqual(
      (listed.json() as { agents: AgentSummary[] }).agents.map((agent) => agent.id),
      ["pc-alice"],
    );

    // The operator token still sees every account's agents.
    const all = await server.app.inject({
      method: "GET",
      url: "/api/agents",
      headers: { "x-raiko-token": OPERATOR_TOKEN },
    });
    assert.deepEqual(
      (all.json() as { agents: AgentSummary[] }).agents.map((agent) => agent.id).sort(),
      ["pc-alice", "pc-bob"],
    );

    // Alice's phone gets a snapshot with her agents and nobody else's.
    const phone = await server.connect(server.alice.jwt);
    const snapshot = waitFor(
      phone,
      (envelope) =>
        envelope.type === ServerEventType.DeviceState &&
        (envelope.payload as DeviceStatePayload).agents.some((agent) => agent.id === "pc-alice"),
    );
    send(phone, ClientEventType.DeviceRegister, {
      deviceId: "phone-alice",
      name: "Alice phone",
      platform: "android",
      kind: "mobile",
    });
    const state = (await snapshot).payload as DeviceStatePayload;
    assert.ok(!state.agents.some((agent) => agent.id === "pc-bob"));
    assert.deepEqual(
      state.devices.map((device) => device.id),
      ["phone-alice"],
    );

    // Her command reaches her PC.
    const dispatched = waitFor(server.aliceAgent, (envelope) => envelope.type === ServerEventType.CommandDispatch);
    const sent = await server.app.inject({
      method: "POST",
      url: "/api/commands",
      headers: bearer(server.alice),
      payload: lockCommand("cmd-alice-1", "pc-alice"),
    });
    assert.equal(sent.statusCode, 202);
    await dispatched;

    const history = await server.app.inject({ method: "GET", url: "/api/commands", headers: bearer(server.bob) });
    assert.deepEqual((history.json() as { commands: unknown[] }).commands, []);
  } finally {
    await server.close();
  }
});

test("[SP04-C04] another user's agent ID returns 404 over REST and the WebSocket", async () => {
  const server = await start();
  try {
    const sent = await server.app.inject({
      method: "POST",
      url: "/api/commands",
      headers: bearer(server.alice),
      payload: lockCommand("cmd-steal", "pc-bob"),
    });
    assert.equal(sent.statusCode, 404);
    assert.equal((sent.json() as { message: string }).message, "Agent pc-bob not found.");

    const status = await server.app.inject({
      method: "GET",
      url: "/api/devices/pc-bob/status",
      headers: bearer(server.alice),
    });
    assert.equal(status.statusCode, 404);

    const renamed = await server.app.inject({
      method: "PATCH",
      url: "/api/devices/pc-bob/name",
      headers: bearer(server.alice),
      payload: { name: "mine now" },
    });
    assert.equal(renamed.statusCode, 404);

    const removed = await server.app.inject({
      method: "DELETE",
      url: "/api/devices/pc-bob",
      headers: bearer(server.alice),
    });
    assert.equal(removed.statusCode, 404);
    assert.equal(await server.owner("pc-bob"), "bob");

    // The same command over the WebSocket is refused, and Bob's PC hears nothing.
    const phone = await server.connect(server.alice.jwt);
    const refused = waitFor(phone, (envelope) => envelope.type === ServerEventType.Error);
    const silence = assertNothing(server.bobAgent, (envelope) => envelope.type === ServerEventType.CommandDispatch);
    send(phone, ClientEventType.CommandSend, lockCommand("cmd-steal-ws", "pc-bob"));
    assert.equal(((await refused).payload as ErrorPayload).message, "Agent pc-bob not found.");
    await silence;

    // Bob can still manage his own PC.
    const own = await server.app.inject({
      method: "GET",
      url: "/api/devices/pc-bob/status",
      headers: bearer(server.bob),
    });
    assert.equal(own.statusCode, 200);

    const unsigned = await server.app.inject({
      method: "GET",
      url: "/api/agents",
      headers: { authorization: "Bearer not-a-token" },
    });
    assert.equal(unsigned.statusCode, 401);
  } finally {
    await server.close();
  }
});

test("[SP04-C04] heartbeats keep the owner, and a PC owned by someone else cannot be taken over", async () => {
  const server = await start();
  try {
    send(server.aliceAgent, ClientEventType.Heartbeat, {
      clientId: "pc-alice",
      status: "online",
      sentAt: new Date().toISOString(),
    });
    // A heartbeat for another client's ID is ignored rather than refreshing it.
    send(server.bobAgent, ClientEventType.Heartbeat, {
      clientId: "pc-alice",
      status: "online",
      sentAt: new Date().toISOString(),
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await server.owner("pc-alice"), "alice");

    // Bob's key cannot register under Alice's agent ID.
    const intruder = await server.connect(server.bob.apiKey);
    const refused = waitFor(intruder, (envelope) => envelope.type === ServerEventType.Error);
    const closed = new Promise<void>((resolve) => intruder.once("close", () => resolve()));
    send(intruder, ClientEventType.AgentRegister, {
      agentId: "pc-alice",
      name: "pc-alice",
      platform: "windows",
    });
    assert.equal(((await refused).payload as ErrorPayload).message, "Agent pc-alice belongs to another account.");
    await closed;
    assert.equal(await server.owner("pc-alice"), "alice");
    assert.equal(server.aliceAgent.readyState, WebSocket.OPEN);

    // The rightful owner reconnecting keeps the agent.
    server.aliceAgent.terminate();
    const back = await server.connect(server.alice.apiKey);
    const acked = waitFor(back, (envelope) => envelope.type === ServerEventType.Ack);
    send(back, ClientEventType.AgentRegister, { agentId: "pc-alice", name: "pc-alice", platform: "windows" });
    await acked;
    assert.equal(await server.owner("pc-alice"), "alice");
  } finally {
    await server.close();
  }
});

test("[SP04-C04] a socket with no valid token is refused", async () => {
  const server = await start();
  try {
    await assert.rejects(server.connect("sk_test_unknown"), /401/);
    await assert.rejects(server.connect("not-a-token"), /401/);
  } finally {
    await server.close();
  }
});

function send(socket: WebSocket, type: ClientEventType, payload: unknown): void {
  socket.send(JSON.stringify({ type, payload }));
}

function waitFor(
  socket: WebSocket,
  predicate: (envelope: RaikoEnvelope<unknown>) => boolean,
  timeoutMs = 3000,
): Promise<RaikoEnvelope<unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off("message", onMessage);
      reject(new Error("Timed out waiting for a message."));
    }, timeoutMs);
    const onMessage = (raw: RawData) => {
      const envelope = JSON.parse(raw.toString()) as RaikoEnvelope<unknown>;
      if (predicate(envelope)) {
        clearTimeout(timer);
        socket.off("message", onMessage);
        resolve(envelope);
      }
    };
    socket.on("message", onMessage);
  });
}

function assertNothing(
  socket: WebSocket,
  predicate: (envelope: RaikoEnvelope<unknown>) => boolean,
  timeoutMs = 250,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onMessage = (raw: RawData) => {
      const envelope = JSON.parse(raw.toString()) as RaikoEnvelope<unknown>;
      if (predicate(envelope)) {
        socket.off("message", onMessage);
        reject(new Error(`Unexpected message: ${JSON.stringify(envelope)}`));
      }
    };
    socket.on("message", onMessage);
    setTimeout(() => {
      socket.off("message", onMessage);
      resolve();
    }, timeoutMs);
  });
}
