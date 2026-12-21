import assert from "node:assert/strict";
import test from "node:test";
import Fastify from "fastify";
import jwt from "jsonwebtoken";
import { generateJWT, verifyJWT } from "../utils/jwt.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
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
