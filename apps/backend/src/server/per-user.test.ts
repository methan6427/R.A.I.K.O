import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import WebSocket, { type RawData } from "ws";
import {
  AgentCommand,
  ClientEventType,
  ServerEventType,
  type ActivityEntry,
  type RaikoEnvelope,
} from "@raiko/shared-types";
import type { BackendConfig } from "../config/env.js";
import { Logger } from "../core/logger.js";
import { createInMemoryDatabase } from "../database/test-database.js";
import { generateJWT } from "../utils/jwt.js";
import type { Mailer } from "../utils/email.js";
import { createApp } from "./create-app.js";
import { NOT_SIGNED_IN, SERVER_FAILED, retryIn } from "./errors.js";

process.env.JWT_SECRET = "test-secret-for-sp04-c07";

const OPERATOR_TOKEN = "integration-secret";
const OPERATOR = { "x-raiko-token": OPERATOR_TOKEN };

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

/** Alice and Bob, each with one PC online under their own API key. */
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
    const apiKey = `sk_test_${id}`;
    await database.query(
      `INSERT INTO users (id, email, display_name, password_hash, email_verified) VALUES ($1, $2, $3, 'x', TRUE)`,
      [id, email, id],
    );
    await database.query(`INSERT INTO auth_keys (user_id, api_key) VALUES ($1, $2)`, [id, apiKey]);
    return { id, apiKey, headers: { authorization: `Bearer ${generateJWT(id, email, false)}` } };
  }

  async function registerAgent(token: string, agentId: string): Promise<void> {
    const socket = await new Promise<WebSocket>((resolve, reject) => {
      const candidate = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
      candidate.once("open", () => resolve(candidate));
      candidate.once("error", reject);
    });
    sockets.push(socket);
    const acked = waitFor(socket, (envelope) => envelope.type === ServerEventType.Ack);
    socket.send(
      JSON.stringify({
        type: ClientEventType.AgentRegister,
        payload: { agentId, name: agentId, platform: "windows", supportedCommands: [AgentCommand.Lock] },
      }),
    );
    await acked;
  }

  const alice = await account("alice");
  const bob = await account("bob");
  await registerAgent(alice.apiKey, "pc-alice");
  await registerAgent(bob.apiKey, "pc-bob");

  return {
    app: bundle.app,
    modules: bundle.modules,
    alice,
    bob,
    async close() {
      for (const socket of sockets) {
        socket.terminate();
      }
      await bundle.app.close();
      await database.close();
    },
  };
}

function waitFor(
  socket: WebSocket,
  predicate: (envelope: RaikoEnvelope<unknown>) => boolean,
): Promise<RaikoEnvelope<unknown>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Timed out waiting for a message.")), 3000);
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

function actors(body: string, key: "activity"): string[] {
  const entries = (JSON.parse(body) as Record<typeof key, ActivityEntry[]>)[key];
  return [...new Set(entries.map((entry) => entry.actorId))].sort();
}

test("[SP04-C07] activity is filtered by user", async () => {
  const server = await start();
  try {
    const forAlice = await server.app.inject({ method: "GET", url: "/api/activity", headers: server.alice.headers });
    assert.equal(forAlice.statusCode, 200);
    assert.deepEqual(actors(forAlice.body, "activity"), ["pc-alice"]);

    const forBob = await server.app.inject({ method: "GET", url: "/api/activity", headers: server.bob.headers });
    assert.deepEqual(actors(forBob.body, "activity"), ["pc-bob"]);

    // The overview the app loads first is filtered the same way.
    const overview = await server.app.inject({ method: "GET", url: "/api/overview", headers: server.alice.headers });
    assert.deepEqual(actors(overview.body, "activity"), ["pc-alice"]);

    // The shared operator token still sees every PC.
    const all = await server.app.inject({ method: "GET", url: "/api/activity", headers: OPERATOR });
    assert.deepEqual(actors(all.body, "activity"), ["pc-alice", "pc-bob"]);
  } finally {
    await server.close();
  }
});

test("[SP04-C07] each account keeps its own settings", async () => {
  const server = await start();
  try {
    const defaults = await server.app.inject({ method: "GET", url: "/api/settings", headers: server.alice.headers });
    assert.equal(defaults.statusCode, 200);
    assert.deepEqual(JSON.parse(defaults.body).settings, {
      confirmBeforeExecute: true,
      listeningTimeoutSeconds: 10,
      defaultAgentId: null,
    });

    const saved = await server.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: server.alice.headers,
      payload: { confirmBeforeExecute: false, defaultAgentId: "pc-alice" },
    });
    assert.equal(saved.statusCode, 200);
    const aliceSettings = { confirmBeforeExecute: false, listeningTimeoutSeconds: 10, defaultAgentId: "pc-alice" };
    assert.deepEqual(JSON.parse(saved.body).settings, aliceSettings);

    // A second change keeps the first.
    const again = await server.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: server.alice.headers,
      payload: { listeningTimeoutSeconds: 20 },
    });
    assert.deepEqual(JSON.parse(again.body).settings, { ...aliceSettings, listeningTimeoutSeconds: 20 });

    const forBob = await server.app.inject({ method: "GET", url: "/api/settings", headers: server.bob.headers });
    assert.equal(JSON.parse(forBob.body).settings.confirmBeforeExecute, true);

    const refusals: Array<[unknown, string]> = [
      [{ defaultAgentId: "pc-alice" }, "That PC isn't on your account."],
      [{ listeningTimeoutSeconds: 600 }, "listeningTimeoutSeconds must be a whole number from 3 to 60."],
      [{ confirmBeforeExecute: "yes" }, "confirmBeforeExecute must be true or false."],
      [{ theme: "dark" }, '"theme" isn\'t a setting.'],
    ];
    for (const [payload, message] of refusals) {
      const refused = await server.app.inject({
        method: "PUT",
        url: "/api/settings",
        headers: server.bob.headers,
        payload: payload as Record<string, unknown>,
      });
      assert.equal(refused.statusCode, 400, JSON.stringify(payload));
      assert.deepEqual(JSON.parse(refused.body), { error: message });
    }

    const operator = await server.app.inject({ method: "GET", url: "/api/settings", headers: OPERATOR });
    assert.equal(operator.statusCode, 403);
    const nobody = await server.app.inject({ method: "GET", url: "/api/settings" });
    assert.equal(nobody.statusCode, 401);
    assert.deepEqual(JSON.parse(nobody.body), { error: NOT_SIGNED_IN });
  } finally {
    await server.close();
  }
});

test("[SP04-C07] limits answer 429 with a retry time", async () => {
  assert.equal(retryIn(1), "Try again in 1 second.");
  assert.equal(retryIn(40), "Try again in 40 seconds.");
  assert.equal(retryIn(61), "Try again in 2 minutes.");

  const server = await start();
  try {
    let limited;
    for (let attempt = 0; attempt < 11; attempt += 1) {
      limited = await server.app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: "nobody@raiko.local", password: "wrong-password" },
      });
    }
    assert.ok(limited);
    assert.equal(limited.statusCode, 429);

    const wait = Number(limited.headers["retry-after"]);
    assert.ok(wait > 0 && wait <= 15 * 60, `Retry-After was ${String(limited.headers["retry-after"])}`);
    const body = JSON.parse(limited.body);
    assert.equal(body.retryAfterSeconds, wait);
    assert.equal(body.error, `Too many requests. ${retryIn(wait)}`);
    assert.match(body.error, /^Too many requests\. Try again in 15 minutes\.$/);
  } finally {
    await server.close();
  }
});

test("[SP04-C07] failures are answered in plain words, without internals", async () => {
  const server = await start();
  try {
    const missing = await server.app.inject({ method: "GET", url: "/api/nothing-here?x=1", headers: OPERATOR });
    assert.equal(missing.statusCode, 404);
    assert.deepEqual(JSON.parse(missing.body), {
      error: "The RAIKO server has no GET /api/nothing-here. The app and the server may be different versions.",
    });

    const garbled = await server.app.inject({
      method: "POST",
      url: "/api/claims",
      headers: { ...server.alice.headers, "content-type": "application/json" },
      payload: "{not json",
    });
    assert.equal(garbled.statusCode, 400);
    assert.deepEqual(JSON.parse(garbled.body), { error: "The request body isn't valid JSON." });

    server.modules.activity.list = async () => {
      throw new Error("relation activity_logs: connection reset by peer at 10.0.0.5");
    };
    const broken = await server.app.inject({ method: "GET", url: "/api/activity", headers: OPERATOR });
    assert.equal(broken.statusCode, 500);
    assert.deepEqual(JSON.parse(broken.body), { error: SERVER_FAILED });
  } finally {
    await server.close();
  }
});
