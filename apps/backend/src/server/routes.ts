import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { CommandSendPayload } from "@raiko/shared-types";
import { createReadStream, unlinkSync } from "fs";
import type { ModuleContainer } from "./module-container.js";
import type { PostgresDatabase } from "../database/database.js";
import { registerAuthRoutes } from "../modules/auth/auth-routes.js";
import { registerClaimRoutes } from "./claim-routes.js";
import { registerUserSettingsRoutes } from "./user-settings-routes.js";
import { NOT_SIGNED_IN } from "./errors.js";
import { resolvePrincipal, type Principal } from "../modules/auth/principal.js";
import { verifyJWT } from "../utils/jwt.js";
import type { Mailer } from "../utils/email.js";

export async function registerRoutes(
  app: FastifyInstance,
  modules: ModuleContainer,
  database: PostgresDatabase,
  mailer: Mailer,
): Promise<void> {
  await registerAuthRoutes(app, database, mailer);
  registerClaimRoutes(app, modules, database);
  registerUserSettingsRoutes(app, modules, database);
  app.get("/health", async () => ({
    status: "ok",
    uptime: process.uptime(),
  }));

  app.get("/api/overview", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }

    const [devices, agents, activity, commands] = await Promise.all([
      modules.devices.listDevices(principal),
      modules.devices.listAgents(principal),
      modules.activity.list(principal),
      modules.commands.list(principal),
    ]);

    return {
      devices,
      agents,
      activity,
      commands,
      automation: modules.automation.listRules(),
    };
  });

  app.get("/api/devices", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }

    return {
      devices: await modules.devices.listDevices(principal),
    };
  });

  app.get("/api/agents", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }

    return {
      agents: await modules.devices.listAgents(principal),
    };
  });

  app.get("/api/activity", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }

    return {
      activity: await modules.activity.list(principal),
    };
  });

  app.get("/api/commands", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }

    return {
      commands: await modules.commands.list(principal),
    };
  });

  app.post<{ Body: CommandSendPayload }>("/api/commands", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }

    // Someone else's agent looks the same as one that does not exist.
    const targetAgentId = request.body?.targetAgentId;
    if (typeof targetAgentId !== "string" || !(await modules.devices.canAccessAgent(principal, targetAgentId))) {
      reply.code(404);
      return {
        status: "rejected",
        message: `Agent ${String(targetAgentId)} not found.`,
      };
    }

    const result = await modules.commands.dispatch(request.body);
    reply.code(result.ok ? 202 : 409);

    return {
      status: result.ok ? "accepted" : "rejected",
      message: result.message,
    };
  });

  app.post<{ Body: { text: string; voice?: string; speed?: number } }>(
    "/api/tts",
    async (request, reply) => {
      if (!(await ensureAuthorized(modules, database, request, reply))) {
        return;
      }

      const { text, voice, speed } = request.body;

      if (!text || typeof text !== "string" || text.trim().length === 0) {
        return reply.code(400).send({
          error: "Invalid text parameter",
        });
      }

      try {
        const audioPath = await modules.voice.textToSpeech(text, { voice, speed });

        reply.type("audio/wav");
        const stream = createReadStream(audioPath);

        stream.on("end", () => {
          try {
            unlinkSync(audioPath);
          } catch {
            // Ignore cleanup errors
          }
        });

        return reply.send(stream);
      } catch (error) {
        return reply.code(500).send({
          error: error instanceof Error ? error.message : "Text-to-speech failed",
        });
      }
    },
  );

  app.get<{ Querystring: { available: string } }>("/api/tts/voices", async (request, reply) => {
    if (!(await ensureAuthorized(modules, database, request, reply))) {
      return;
    }

    const voices = await modules.voice.getAvailableVoices();
    return {
      voices,
    };
  });

  app.post<{ Body: { text: string; agents: string[]; userName: string | undefined } }>(
    "/api/intent-parse",
    async (request, reply) => {
      if (!(await ensureAuthorized(modules, database, request, reply))) {
        return;
      }

      const { text, agents, userName } = request.body;

      if (!text || typeof text !== "string" || text.trim().length === 0) {
        return reply.code(400).send({
          error: "Invalid text parameter",
        });
      }

      if (!agents || !Array.isArray(agents) || agents.length === 0) {
        return reply.code(400).send({
          error: "Invalid agents parameter",
        });
      }

      try {
        const result = modules.intent.parse({
          text,
          agents,
          userName: userName || undefined,
        });

        return result;
      } catch (error) {
        return reply.code(500).send({
          error: error instanceof Error ? error.message : "Intent parsing failed",
        });
      }
    },
  );

  // ── Device management: each account changes only its own devices ─────────

  app.patch<{ Params: { id: string }; Body: { name: string } }>("/api/devices/:id/name", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }
    const { id } = request.params;
    const { name } = request.body ?? {};

    if (!name || typeof name !== "string" || name.trim().length === 0 || name.length > 255) {
      return reply.code(400).send({ error: "Invalid name" });
    }

    const owner = ownerFilter(principal, 3);
    const result = await database.query<{ id: string }>(
      `UPDATE agents SET name = $1, updated_at = NOW() WHERE id = $2${owner.sql} RETURNING id`,
      [name.trim(), id, ...owner.params],
    );

    if (result.rows.length === 0) {
      return reply.code(404).send({ error: "Agent not found" });
    }

    return { success: true };
  });

  app.delete<{ Params: { id: string } }>("/api/devices/:id", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }
    const { id } = request.params;
    const owner = ownerFilter(principal, 2);

    const agents = await database.query<{ id: string }>(
      `DELETE FROM agents WHERE id = $1${owner.sql} RETURNING id`,
      [id, ...owner.params],
    );
    const devices = await database.query<{ id: string }>(
      `DELETE FROM devices WHERE id = $1${owner.sql} RETURNING id`,
      [id, ...owner.params],
    );

    if (agents.rows.length === 0 && devices.rows.length === 0) {
      return reply.code(404).send({ error: "Device not found" });
    }

    return { success: true, message: "Device removed" };
  });

  app.get<{ Params: { id: string } }>("/api/devices/:id/status", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }
    const { id } = request.params;
    const owner = ownerFilter(principal, 2);

    const agentResult = await database.query<{ status: string; last_seen_at: string | Date }>(
      `SELECT status, last_seen_at FROM agents WHERE id = $1${owner.sql}`,
      [id, ...owner.params],
    );

    if (agentResult.rows.length === 0) {
      return reply.code(404).send({ error: "Agent not found" });
    }

    const row = agentResult.rows[0]!;
    return {
      status: row.status,
      lastSeen: row.last_seen_at instanceof Date ? row.last_seen_at.toISOString() : row.last_seen_at,
    };
  });
}

/** Limits a query to the user's own rows; the operator sees every row. */
function ownerFilter(principal: Principal, parameterIndex: number): { sql: string; params: string[] } {
  return principal.kind === "user"
    ? { sql: ` AND user_id = $${parameterIndex}`, params: [principal.userId] }
    : { sql: "", params: [] };
}

/**
 * A signed-in user sends `Authorization: Bearer <jwt>`; the operator and older
 * clients send `x-raiko-token`. Replies 401 and returns null otherwise.
 */
export async function ensureAuthorized(
  modules: ModuleContainer,
  database: PostgresDatabase,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<Principal | null> {
  const authorization = request.headers.authorization;
  let principal: Principal | null;
  if (authorization?.startsWith("Bearer ")) {
    const claims = verifyJWT(authorization.slice("Bearer ".length));
    principal = claims ? { kind: "user", userId: claims.userId } : null;
  } else {
    const header = request.headers["x-raiko-token"];
    principal = await resolvePrincipal(typeof header === "string" ? header : undefined, {
      auth: modules.auth,
      database,
    });
  }

  if (!principal) {
    reply.code(401).send({ error: NOT_SIGNED_IN });
  }
  return principal;
}
