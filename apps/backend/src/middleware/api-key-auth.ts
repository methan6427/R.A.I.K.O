import type { FastifyRequest, FastifyReply } from "fastify";
import type { DatabaseClient } from "../database/database.js";
import type { QueryResultRow } from "pg";

export interface ApiKeyUser {
  userId: string;
  apiKeyId: number;
}

declare module "fastify" {
  interface FastifyRequest {
    apiKeyUser?: ApiKeyUser;
  }
}

interface AuthKeyRow extends QueryResultRow {
  id: number;
  user_id: string;
}

export function createApiKeyAuth(database: DatabaseClient) {
  return async function apiKeyAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const authHeader = request.headers.authorization;
    const apiKey =
      authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : (request.query as Record<string, string>)["key"];

    if (!apiKey) {
      reply.code(401).send({ error: "API key required" });
      return;
    }

    const result = await database.query<AuthKeyRow>(
      `SELECT id, user_id FROM auth_keys WHERE api_key = $1 AND revoked_at IS NULL`,
      [apiKey],
    );

    if (result.rows.length === 0) {
      reply.code(401).send({ error: "Invalid API key" });
      return;
    }

    // Update last_used_at non-blocking
    database
      .query(`UPDATE auth_keys SET last_used_at = NOW() WHERE id = $1`, [result.rows[0]!.id])
      .catch(() => {});

    request.apiKeyUser = {
      userId: result.rows[0]!.user_id,
      apiKeyId: result.rows[0]!.id,
    };
  };
}
