import assert from "node:assert/strict";
import test from "node:test";
import { Logger } from "../../core/logger.js";
import { createInMemoryDatabase } from "../../database/test-database.js";
import { createApp } from "../../server/create-app.js";
import { bearer, testConfig } from "../../server/test-server.js";
import type { Mailer } from "../../utils/email.js";
import { generateJWT } from "../../utils/jwt.js";

process.env.JWT_SECRET = "test-secret-for-sp04-c03";

const PASSWORD = "Sup3rSecret";

class FakeMailer implements Mailer {
  readonly verifications: { to: string; token: string }[] = [];

  async sendVerificationEmail(to: string, token: string): Promise<void> {
    this.verifications.push({ to, token });
  }
}

async function start() {
  const logger = new Logger("test", { minLevel: "error", sink: () => {} });
  const database = createInMemoryDatabase(logger);
  const mailer = new FakeMailer();
  const { app } = await createApp(testConfig, { logger, database, mailer });
  return {
    app,
    database,
    mailer,
    async close() {
      await app.close();
      await database.close();
    },
  };
}

type Started = Awaited<ReturnType<typeof start>>;

function signUp(server: Started, email: string, password = PASSWORD) {
  return server.app.inject({ method: "POST", url: "/auth/signup", payload: { email, password } });
}

function logIn(server: Started, email: string, password = PASSWORD) {
  return server.app.inject({ method: "POST", url: "/auth/login", payload: { email, password } });
}

function verify(server: Started, token: string) {
  return server.app.inject({ method: "GET", url: `/auth/verify-email?token=${encodeURIComponent(token)}` });
}

test("[SP04-C03] sign up, verify by email link, then log in and read /auth/me", async () => {
  const server = await start();
  try {
    const created = await signUp(server, "New.User@Raiko.local");
    assert.equal(created.statusCode, 201);
    assert.equal(server.mailer.verifications.length, 1);
    assert.equal(server.mailer.verifications[0]!.to, "New.User@Raiko.local");

    const stored = await server.database.query<{ password_hash: string; email_verified: boolean }>(
      `SELECT password_hash, email_verified FROM users WHERE email = 'new.user@raiko.local'`,
    );
    assert.equal(stored.rows.length, 1);
    assert.notEqual(stored.rows[0]!.password_hash, PASSWORD);
    assert.equal(stored.rows[0]!.email_verified, false);

    const early = await logIn(server, "new.user@raiko.local");
    assert.equal(early.statusCode, 403, "an unverified account cannot log in yet");

    const verified = await verify(server, server.mailer.verifications[0]!.token);
    assert.equal(verified.statusCode, 200);

    const login = await logIn(server, "NEW.USER@raiko.local");
    assert.equal(login.statusCode, 200);
    const { jwt, email } = login.json() as { jwt: string; email: string };
    assert.equal(email, "new.user@raiko.local");

    const me = await server.app.inject({ method: "GET", url: "/auth/me", headers: { authorization: `Bearer ${jwt}` } });
    assert.equal(me.statusCode, 200);
    assert.equal((me.json() as { email: string }).email, "new.user@raiko.local");
  } finally {
    await server.close();
  }
});

test("[SP04-C03] sign-up input is checked and an email can only register once", async () => {
  const server = await start();
  try {
    assert.equal((await signUp(server, "not-an-email")).statusCode, 400);
    assert.equal((await signUp(server, "weak@raiko.local", "short")).statusCode, 400);
    assert.equal((await signUp(server, "weak@raiko.local", "alllowercase1")).statusCode, 400);
    assert.equal((await signUp(server, "taken@raiko.local")).statusCode, 201);
    assert.equal((await signUp(server, "TAKEN@raiko.local")).statusCode, 409);
    assert.equal(server.mailer.verifications.length, 1);
  } finally {
    await server.close();
  }
});

test("[SP04-C03] a used, expired or unknown verification link is refused", async () => {
  const server = await start();
  try {
    await signUp(server, "used@raiko.local");
    const usedToken = server.mailer.verifications[0]!.token;
    assert.equal((await verify(server, usedToken)).statusCode, 200);
    assert.equal((await verify(server, usedToken)).statusCode, 400, "a link works once");

    await signUp(server, "late@raiko.local");
    const lateToken = server.mailer.verifications[1]!.token;
    await server.database.query(
      `UPDATE email_verification_tokens SET expires_at = NOW() - INTERVAL '1 minute' WHERE token = $1`,
      [lateToken],
    );
    assert.equal((await verify(server, lateToken)).statusCode, 400);
    assert.equal((await logIn(server, "late@raiko.local")).statusCode, 403);

    assert.equal((await verify(server, "0".repeat(64))).statusCode, 400);
    assert.equal(
      (await server.app.inject({ method: "GET", url: "/auth/verify-email" })).statusCode,
      400,
    );
  } finally {
    await server.close();
  }
});

test("[SP04-C03] a wrong password, unknown email or missing password gets no hint", async () => {
  const server = await start();
  try {
    await signUp(server, "pending@raiko.local");

    const wrong = await logIn(server, "pending@raiko.local", "Wr0ngPassword");
    const unknown = await logIn(server, "nobody@raiko.local");
    assert.equal(wrong.statusCode, 401, "an unverified email with a wrong password looks like any bad login");
    assert.equal(unknown.statusCode, 401);
    assert.deepEqual(wrong.json(), unknown.json());

    const missing = await server.app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "pending@raiko.local" },
    });
    assert.equal(missing.statusCode, 400);
  } finally {
    await server.close();
  }
});

test("[SP04-C03] login is rate limited per address", async () => {
  const server = await start();
  try {
    const codes: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      codes.push((await logIn(server, "nobody@raiko.local")).statusCode);
    }
    assert.deepEqual(codes.slice(0, 10), Array(10).fill(401));
    assert.equal(codes[10], 429);
  } finally {
    await server.close();
  }
});

test("[SP04-C09] opening the app renews the sign-in, until the account is gone", async () => {
  const server = await start();
  try {
    await signUp(server, "stay@raiko.local");
    await verify(server, server.mailer.verifications[0]!.token);
    const { jwt } = (await logIn(server, "stay@raiko.local")).json() as { jwt: string };
    const refresh = (token: string) =>
      server.app.inject({ method: "POST", url: "/auth/refresh", headers: bearer(token) });

    const renewed = await refresh(jwt);
    assert.equal(renewed.statusCode, 200);
    const body = renewed.json() as { jwt: string; email: string };
    assert.equal(body.email, "stay@raiko.local");
    assert.equal((await refresh(body.jwt)).statusCode, 200);

    assert.equal((await refresh("not-a-token")).statusCode, 401);
    assert.equal((await refresh(generateJWT("user-gone", "gone@raiko.local", false))).statusCode, 401);
  } finally {
    await server.close();
  }
});
