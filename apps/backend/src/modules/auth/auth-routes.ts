import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import type { QueryResultRow } from "pg";
import type { PostgresDatabase } from "../../database/database.js";
import { hashPassword, verifyPassword } from "../../utils/password.js";
import { generateJWT } from "../../utils/jwt.js";
import { generateAPIKey } from "../../utils/api-key.js";
import type { Mailer } from "../../utils/email.js";
import { jwtAuth } from "../../middleware/jwt-auth.js";

interface UserRow extends QueryResultRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string | null;
  is_admin: boolean;
  email_verified: boolean;
  created_at: string | Date;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_RE = /^(?=.*[A-Z])(?=.*\d).{8,}$/;

// Per address, on top of the global limit. Set on the route itself: that is
// where @fastify/rate-limit reads it.
const SIGN_IN_LIMIT = { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } };
const NEW_KEY_LIMIT = { config: { rateLimit: { max: 3, timeWindow: "1 hour" } } };

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505";
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  database: PostgresDatabase,
  mailer: Mailer,
): Promise<void> {
  // POST /auth/signup
  app.post<{ Body: { email: string; password: string } }>("/auth/signup", SIGN_IN_LIMIT, async (request, reply) => {
    const { email, password } = request.body ?? {};

    if (!email || !EMAIL_RE.test(email)) {
      return reply.code(400).send({ error: "Invalid email address" });
    }
    if (!password || !PASSWORD_RE.test(password)) {
      return reply.code(400).send({
        error: "Password must be at least 8 characters with 1 uppercase and 1 number",
      });
    }

    const existing = await database.query<UserRow>(
      `SELECT id FROM users WHERE email = $1`,
      [email.toLowerCase()],
    );
    if (existing.rows.length > 0) {
      return reply.code(409).send({ error: "Email already registered" });
    }

    const passwordHash = await hashPassword(password);
    const userId = `user-${randomBytes(8).toString("hex")}`;
    const apiKey = generateAPIKey();
    const verificationToken = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    try {
      await database.transaction(async (client) => {
        await client.query(
          `INSERT INTO users (id, email, display_name, password_hash, is_admin, email_verified, updated_at)
           VALUES ($1, $2, $3, $4, FALSE, FALSE, NOW())`,
          [userId, email.toLowerCase(), email.split("@")[0], passwordHash],
        );
        await client.query(
          `INSERT INTO auth_keys (user_id, api_key) VALUES ($1, $2)`,
          [userId, apiKey],
        );
        await client.query(
          `INSERT INTO email_verification_tokens (user_id, token, expires_at)
           VALUES ($1, $2, $3)`,
          [userId, verificationToken, expiresAt.toISOString()],
        );
      });
    } catch (error) {
      // Two sign-ups with the same email at once: the unique index decides.
      if (isUniqueViolation(error)) {
        return reply.code(409).send({ error: "Email already registered" });
      }
      throw error;
    }

    try {
      await mailer.sendVerificationEmail(email, verificationToken);
    } catch {
      // Non-fatal: user still created, they can request resend
    }

    return reply.code(201).send({ success: true, message: "Check your email to verify your account" });
  });

  // GET /auth/verify-email?token=XXX
  app.get<{ Querystring: { token: string } }>("/auth/verify-email", async (request, reply) => {
    const { token } = request.query;
    if (!token) return reply.code(400).send({ error: "Missing token" });

    interface TokenRow extends QueryResultRow { id: number; user_id: string; }
    const result = await database.query<TokenRow>(
      `SELECT id, user_id FROM email_verification_tokens
       WHERE token = $1 AND expires_at > NOW() AND used_at IS NULL`,
      [token],
    );

    if (result.rows.length === 0) {
      return reply.code(400).send({ error: "Invalid or expired verification link" });
    }

    const { id: tokenId, user_id: userId } = result.rows[0]!;

    await database.transaction(async (client) => {
      await client.query(`UPDATE users SET email_verified = TRUE, updated_at = NOW() WHERE id = $1`, [userId]);
      await client.query(`UPDATE email_verification_tokens SET used_at = NOW() WHERE id = $1`, [tokenId]);
    });

    return { success: true, message: "Email verified! You can now log in." };
  });

  // POST /auth/login
  app.post<{ Body: { email: string; password: string } }>("/auth/login", SIGN_IN_LIMIT, async (request, reply) => {
    const { email, password } = request.body ?? {};

    if (!email || !EMAIL_RE.test(email)) {
      return reply.code(400).send({ error: "Invalid email address" });
    }
    if (!password || typeof password !== "string") {
      return reply.code(400).send({ error: "Password is required" });
    }

    const result = await database.query<UserRow>(
      `SELECT id, email, display_name, password_hash, is_admin, email_verified
       FROM users WHERE email = $1`,
      [email.toLowerCase()],
    );

    const user = result.rows[0];
    if (!user || !user.password_hash) {
      return reply.code(401).send({ error: "Invalid email or password" });
    }

    const valid = await verifyPassword(password, user.password_hash);
    if (!valid) {
      return reply.code(401).send({ error: "Invalid email or password" });
    }

    // Only after the password matched, so this does not reveal which emails exist.
    if (!user.email_verified) {
      return reply.code(403).send({ error: "Please verify your email first" });
    }

    const token = generateJWT(user.id, user.email, user.is_admin);
    return { jwt: token, userId: user.id, email: user.email, isAdmin: user.is_admin };
  });

  // POST /auth/regenerate-key  (JWT protected)
  app.post("/auth/regenerate-key", { ...NEW_KEY_LIMIT, preHandler: jwtAuth }, async (request, reply) => {
    const userId = request.authUser!.userId;

    await database.query(
      `UPDATE auth_keys SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId],
    );

    const newKey = generateAPIKey();
    await database.query(`INSERT INTO auth_keys (user_id, api_key) VALUES ($1, $2)`, [userId, newKey]);

    const result = await database.query<UserRow>(`SELECT email FROM users WHERE id = $1`, [userId]);
    const email = result.rows[0]?.email;
    if (email) {
      try {
        await mailer.sendAPIKeyEmail(email, newKey);
      } catch {
        // Non-fatal
      }
    }

    return {
      success: true,
      message: "New API key sent to your email. Update your agent config.json.",
    };
  });

  // GET /auth/me  (JWT protected)
  app.get("/auth/me", { preHandler: jwtAuth }, async (request, reply) => {
    const userId = request.authUser!.userId;
    const result = await database.query<UserRow>(
      `SELECT id, email, display_name, is_admin, created_at FROM users WHERE id = $1`,
      [userId],
    );

    if (result.rows.length === 0) {
      return reply.code(404).send({ error: "User not found" });
    }

    const user = result.rows[0]!;
    return {
      userId: user.id,
      email: user.email,
      displayName: user.display_name,
      isAdmin: user.is_admin,
      createdAt: user.created_at,
    };
  });
}
