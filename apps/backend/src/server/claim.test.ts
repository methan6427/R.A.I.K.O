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
  type RaikoEnvelope,
} from "@raiko/shared-types";
import type { BackendConfig } from "../config/env.js";
import { Logger } from "../core/logger.js";
import { createInMemoryDatabase } from "../database/test-database.js";
import { generateJWT } from "../utils/jwt.js";
import type { Mailer } from "../utils/email.js";
import { createApp } from "./create-app.js";

process.env.JWT_SECRET = "test-secret-for-sp04-c06";

const OPERATOR_TOKEN = "integration-secret";
const AGENT = { "x-raiko-token": OPERATOR_TOKEN };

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

/** Alice and Bob signed in, and one unclaimed PC online with the shared token. */
async function start() {
  const logger = new Logger("test", { minLevel: "error", sink: () => {} });
  const database = createInMemoryDatabase(logger);
  const bundle = await createApp(config, { logger, database, mailer: silentMailer });
  bundle.attachGateway();
  await bundle.app.listen({ host: "127.0.0.1", port: 0 });
  const port = (bundle.app.server.address() as AddressInfo).port;
  const sockets: WebSocket[] = [];

  async function account(id: string) {
    const email = `${id}@raiko.local`;
    await database.query(
      `INSERT INTO users (id, email, display_name, password_hash, email_verified) VALUES ($1, $2, $3, 'x', TRUE)`,
      [id, email, id],
    );
    const jwt = generateJWT(id, email, false);
    return { id, jwt, headers: { authorization: `Bearer ${jwt}` } };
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

  const pc = await connect(OPERATOR_TOKEN);
  const acked = waitFor(pc, (envelope) => envelope.type === ServerEventType.Ack);
  send(pc, ClientEventType.AgentRegister, {
    agentId: "pc-desk",
    name: "Desk PC",
    platform: "windows",
    supportedCommands: [AgentCommand.Lock],
  });
  await acked;

  return {
    app: bundle.app,
    database,
    pc,
    connect,
    alice: await account("alice"),
    bob: await account("bob"),
    async issueCode(): Promise<{ code: string; expiresAt: string; owned: boolean }> {
      const issued = await bundle.app.inject({ method: "POST", url: "/api/agents/pc-desk/claim-code", headers: AGENT });
      assert.equal(issued.statusCode, 201);
      return issued.json();
    },
    async listAgents(headers: Record<string, string>): Promise<string[]> {
      const listed = await bundle.app.inject({ method: "GET", url: "/api/agents", headers });
      return (listed.json() as { agents: AgentSummary[] }).agents.map((agent) => agent.id);
    },
    async owner(): Promise<string | null | undefined> {
      const result = await database.query<{ user_id: string | null }>(`SELECT user_id FROM agents WHERE id = 'pc-desk'`);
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

test("[SP04-C06] a claim code works once", async () => {
  const server = await start();
  try {
    const issued = await server.issueCode();
    assert.match(issued.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    assert.equal(issued.owned, false);
    assert.ok(Date.parse(issued.expiresAt) > Date.now());

    // Typed by hand: lower case and no dash still match.
    const claimed = await server.app.inject({
      method: "POST",
      url: "/api/claims",
      headers: server.alice.headers,
      payload: { code: issued.code.replace("-", "").toLowerCase() },
    });
    assert.equal(claimed.statusCode, 200);
    assert.equal((claimed.json() as { agent: AgentSummary }).agent.name, "Desk PC");
    assert.equal(await server.owner(), "alice");

    const again = await server.app.inject({
      method: "POST",
      url: "/api/claims",
      headers: server.bob.headers,
      payload: { code: issued.code },
    });
    assert.equal(again.statusCode, 410);
    assert.equal((again.json() as { message: string }).message, "That code was already used. Show a new one on the PC.");
    assert.equal(await server.owner(), "alice");
  } finally {
    await server.close();
  }
});

test("[SP04-C06] a claim code expires, and a new code replaces the old one", async () => {
  const server = await start();
  try {
    const first = await server.issueCode();
    const second = await server.issueCode();

    const replaced = await server.app.inject({
      method: "POST",
      url: "/api/claims",
      headers: server.alice.headers,
      payload: { code: first.code },
    });
    assert.equal(replaced.statusCode, 404);
    assert.equal((replaced.json() as { message: string }).message, "That code isn't valid. Check it and try again.");

    await server.database.query(`UPDATE agent_claim_codes SET expires_at = $1`, [new Date(Date.now() - 1000).toISOString()]);
    const expired = await server.app.inject({
      method: "POST",
      url: "/api/claims",
      headers: server.alice.headers,
      payload: { code: second.code },
    });
    assert.equal(expired.statusCode, 410);
    assert.equal((expired.json() as { message: string }).message, "That code has expired. Show a new one on the PC.");
    assert.equal(await server.owner(), null);
  } finally {
    await server.close();
  }
});

test("[SP04-C06] the scanned PC appears in the user's list and takes commands", async () => {
  const server = await start();
  try {
    assert.deepEqual(await server.listAgents(server.alice.headers), []);

    const phone = await server.connect(server.alice.jwt);
    const registered = waitFor(phone, (envelope) => envelope.type === ServerEventType.DeviceState);
    send(phone, ClientEventType.DeviceRegister, {
      deviceId: "phone-alice",
      name: "Alice phone",
      platform: "android",
      kind: "mobile",
    });
    const before = (await registered).payload as DeviceStatePayload;
    assert.ok(!before.agents.some((agent) => agent.id === "pc-desk"));

    // The open app is told right away, without reconnecting.
    const pushed = waitFor(
      phone,
      (envelope) =>
        envelope.type === ServerEventType.DeviceState &&
        (envelope.payload as DeviceStatePayload).agents.some((agent) => agent.id === "pc-desk"),
    );
    const { code } = await server.issueCode();
    const claimed = await server.app.inject({
      method: "POST",
      url: "/api/claims",
      headers: server.alice.headers,
      payload: { code },
    });
    assert.equal(claimed.statusCode, 200);
    await pushed;

    assert.ok((await server.listAgents(server.alice.headers)).includes("pc-desk"));
    assert.ok(!(await server.listAgents(server.bob.headers)).includes("pc-desk"));

    const dispatched = waitFor(server.pc, (envelope) => envelope.type === ServerEventType.CommandDispatch);
    const sent = await server.app.inject({
      method: "POST",
      url: "/api/commands",
      headers: server.alice.headers,
      payload: { commandId: "cmd-1", sourceDeviceId: "phone-alice", targetAgentId: "pc-desk", action: AgentCommand.Lock },
    });
    assert.equal(sent.statusCode, 202);
    await dispatched;
  } finally {
    await server.close();
  }
});

test("[SP04-C06] only the PC or its owner gets a code, and only a signed-in user claims", async () => {
  const server = await start();
  try {
    const stranger = await server.app.inject({
      method: "POST",
      url: "/api/agents/pc-desk/claim-code",
      headers: server.bob.headers,
    });
    assert.equal(stranger.statusCode, 404);

    const unknown = await server.app.inject({ method: "POST", url: "/api/agents/pc-ghost/claim-code", headers: AGENT });
    assert.equal(unknown.statusCode, 404);

    const { code } = await server.issueCode();
    const operator = await server.app.inject({ method: "POST", url: "/api/claims", headers: AGENT, payload: { code } });
    assert.equal(operator.statusCode, 403);

    const empty = await server.app.inject({
      method: "POST",
      url: "/api/claims",
      headers: server.alice.headers,
      payload: { code: " - " },
    });
    assert.equal(empty.statusCode, 400);

    const unauthenticated = await server.app.inject({ method: "POST", url: "/api/claims", payload: { code } });
    assert.equal(unauthenticated.statusCode, 401);
    assert.equal(await server.owner(), null);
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
