import assert from "node:assert/strict";
import test from "node:test";
import type { ActivityEntry } from "@raiko/shared-types";
import { NOT_SIGNED_IN, PC_NOT_FOUND, SERVER_FAILED, retryIn } from "./errors.js";
import { startTestServer } from "./test-server.js";

/** Alice and Bob, each with one PC online. */
async function start() {
  const server = await startTestServer();
  const alice = await server.account("alice");
  const bob = await server.account("bob");
  await server.connectAgent(await server.addAgent("pc-alice", "alice"));
  await server.connectAgent(await server.addAgent("pc-bob", "bob"));
  return { ...server, alice, bob };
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
      [{ defaultAgentId: "pc-alice" }, PC_NOT_FOUND],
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
    const missing = await server.app.inject({ method: "GET", url: "/api/nothing-here?x=1", headers: server.alice.headers });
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
    const broken = await server.app.inject({ method: "GET", url: "/api/activity", headers: server.alice.headers });
    assert.equal(broken.statusCode, 500);
    assert.deepEqual(JSON.parse(broken.body), { error: SERVER_FAILED });
  } finally {
    await server.close();
  }
});
