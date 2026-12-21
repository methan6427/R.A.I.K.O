import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import jwt from "jsonwebtoken";
import { Logger } from "../core/logger.js";
import { createInMemoryDatabase } from "../database/test-database.js";
import { generateAPIKey } from "../utils/api-key.js";
import { generateJWT, verifyJWT } from "../utils/jwt.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import { createApiKeyAuth } from "./api-key-auth.js";
import { jwtAuth } from "./jwt-auth.js";

const SECRET = "test-secret-for-sp04-c02";
process.env.JWT_SECRET = SECRET;

test("[SP04-C02] a password hash verifies, rejects a wrong password, and differs per user", async () => {
  const first = await hashPassword("correct horse");
  const second = await hashPassword("correct horse");

  assert.notEqual(first, second, "the same password must hash differently (salted)");
  assert.ok(!first.includes("correct horse"));
  assert.equal(await verifyPassword("correct horse", first), true);
  assert.equal(await verifyPassword("correct horse", second), true);
  assert.equal(await verifyPassword("Correct horse", first), false);
});

test("[SP04-C02] a signed token round-trips; expired, tampered or foreign tokens are refused", () => {
  const token = generateJWT("user-1", "one@raiko.local", false);
  assert.deepEqual(verifyJWT(token), { userId: "user-1", email: "one@raiko.local", isAdmin: false });

  const expired = jwt.sign({ sub: "user-1", email: "one@raiko.local", isAdmin: false }, SECRET, {
    expiresIn: -10,
  });
  assert.equal(verifyJWT(expired), null);

  const [header, , signature] = token.split(".");
  const forgedBody = Buffer.from(JSON.stringify({ sub: "user-1", email: "one@raiko.local", isAdmin: true })).toString(
    "base64url",
  );
  assert.equal(verifyJWT(`${header}.${forgedBody}.${signature}`), null);

  assert.equal(verifyJWT(jwt.sign({ sub: "user-1" }, "some-other-secret")), null);
  assert.equal(verifyJWT(jwt.sign({ sub: "user-1" }, SECRET, { algorithm: "HS512" })), null);
  assert.equal(verifyJWT(jwt.sign({ email: "no-subject@raiko.local" }, SECRET)), null);
  assert.equal(verifyJWT("not-a-token"), null);
});

test("[SP04-C02] the JWT guard refuses missing, malformed and expired tokens", async () => {
  const app = Fastify();
  app.get("/me", { preHandler: jwtAuth }, async (request) => ({ userId: request.authUser?.userId }));

  try {
    const missing = await app.inject({ method: "GET", url: "/me" });
    assert.equal(missing.statusCode, 401);

    const notBearer = await app.inject({ method: "GET", url: "/me", headers: { authorization: "Basic abc" } });
    assert.equal(notBearer.statusCode, 401);

    const expired = jwt.sign({ sub: "user-1" }, SECRET, { expiresIn: -10 });
    const stale = await app.inject({ method: "GET", url: "/me", headers: { authorization: `Bearer ${expired}` } });
    assert.equal(stale.statusCode, 401);

    const good = generateJWT("user-1", "one@raiko.local", false);
    const ok = await app.inject({ method: "GET", url: "/me", headers: { authorization: `Bearer ${good}` } });
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(ok.json(), { userId: "user-1" });
  } finally {
    await app.close();
  }
});

test("[SP04-C02] an API key resolves only to its own user, and a revoked key is refused", async () => {
  const database = createInMemoryDatabase(new Logger("test"));
  await database.ensureReady({ runMigrations: true });
  const app = Fastify();
  app.get("/agent/whoami", { preHandler: createApiKeyAuth(database) }, async (request) => ({
    userId: request.apiKeyUser?.userId,
  }));

  try {
    await database.query(
      `INSERT INTO users (id, email, display_name) VALUES ('alice', 'alice@raiko.local', 'Alice'), ('bob', 'bob@raiko.local', 'Bob')`,
    );
    const aliceKey = generateAPIKey();
    const bobKey = generateAPIKey();
    const revokedKey = generateAPIKey();
    assert.match(aliceKey, /^sk_[0-9a-f]{64}$/);
    assert.notEqual(aliceKey, bobKey);
    await database.query(
      `INSERT INTO auth_keys (user_id, api_key, revoked_at) VALUES ('alice', $1, NULL), ('bob', $2, NULL), ('alice', $3, NOW())`,
      [aliceKey, bobKey, revokedKey],
    );

    const asAlice = await app.inject({ method: "GET", url: "/agent/whoami", headers: { authorization: `Bearer ${aliceKey}` } });
    assert.deepEqual(asAlice.json(), { userId: "alice" });

    const asBob = await app.inject({ method: "GET", url: `/agent/whoami?key=${bobKey}` });
    assert.deepEqual(asBob.json(), { userId: "bob" });

    const revoked = await app.inject({ method: "GET", url: "/agent/whoami", headers: { authorization: `Bearer ${revokedKey}` } });
    assert.equal(revoked.statusCode, 401);

    const unknown = await app.inject({ method: "GET", url: "/agent/whoami", headers: { authorization: `Bearer ${generateAPIKey()}` } });
    assert.equal(unknown.statusCode, 401);

    const missing = await app.inject({ method: "GET", url: "/agent/whoami" });
    assert.equal(missing.statusCode, 401);
  } finally {
    await app.close();
    await database.close();
  }
});
