import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { CommandSendPayload } from "@raiko/shared-types";
import { createReadStream, unlinkSync } from "fs";
import type { ModuleContainer } from "./module-container.js";
import type { PostgresDatabase } from "../database/database.js";
import { registerAuthRoutes } from "../modules/auth/auth-routes.js";
import { registerClaimRoutes } from "./claim-routes.js";
import { registerUserSettingsRoutes } from "./user-settings-routes.js";
import { NOT_SIGNED_IN, PC_NOT_FOUND } from "./errors.js";
import { bearerToken, resolvePrincipal } from "../modules/auth/principal.js";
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
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }

    const [devices, agents, activity, commands] = await Promise.all([
      modules.devices.listDevices(userId),
      modules.devices.listAgents(userId),
      modules.activity.list(userId),
      modules.commands.list(userId),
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
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }

    return {
      devices: await modules.devices.listDevices(userId),
    };
  });

  app.get("/api/agents", async (request, reply) => {
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }

    return {
      agents: await modules.devices.listAgents(userId),
    };
  });

  app.get("/api/activity", async (request, reply) => {
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }

    return {
      activity: await modules.activity.list(userId),
    };
  });

  app.get("/api/commands", async (request, reply) => {
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }

    return {
      commands: await modules.commands.list(userId),
    };
  });

  app.post<{ Body: CommandSendPayload }>("/api/commands", async (request, reply) => {
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }

    const targetAgentId = request.body?.targetAgentId;
    if (typeof targetAgentId !== "string" || !(await modules.devices.ownsAgent(userId, targetAgentId))) {
      reply.code(404);
      return {
        status: "rejected",
        message: PC_NOT_FOUND,
      };
    }

    const result = await modules.commands.dispatch({ ...request.body, sourceDeviceId: userId });
    reply.code(result.ok ? 202 : 409);

    return {
      status: result.ok ? "accepted" : "rejected",
      message: result.message,
    };
  });

  app.post<{ Body: { text: string; voice?: string; speed?: number } }>(
    "/api/tts",
    async (request, reply) => {
      if (!(await requireUser(database, request, reply))) {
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
    if (!(await requireUser(database, request, reply))) {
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
      if (!(await requireUser(database, request, reply))) {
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
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }
    const { id } = request.params;
    const { name } = request.body ?? {};

    if (!name || typeof name !== "string" || name.trim().length === 0 || name.length > 255) {
      return reply.code(400).send({ error: "Invalid name" });
    }

    if (!(await modules.devices.renameAgent(id, userId, name.trim()))) {
      return reply.code(404).send({ error: PC_NOT_FOUND });
    }

    return { success: true };
  });

  app.delete<{ Params: { id: string } }>("/api/devices/:id", async (request, reply) => {
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }
    if (!(await modules.devices.remove(request.params.id, userId))) {
      return reply.code(404).send({ error: PC_NOT_FOUND });
    }

    return { success: true, message: "Device removed" };
  });

  app.get<{ Params: { id: string } }>("/api/devices/:id/status", async (request, reply) => {
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }
    const agent = (await modules.devices.listAgents(userId)).find((candidate) => candidate.id === request.params.id);
    if (!agent) {
      return reply.code(404).send({ error: PC_NOT_FOUND });
    }
    return { status: agent.status, lastSeen: agent.lastSeenAt };
  });
}

/** The account behind `Authorization: Bearer <sign-in>`. Replies 401 and returns null for anyone else, PCs included. */
export async function requireUser(
  database: PostgresDatabase,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<string | null> {
  const principal = await resolvePrincipal(bearerToken(request.headers.authorization), database);
  if (principal?.kind !== "user") {
    reply.code(401).send({ error: NOT_SIGNED_IN });
    return null;
  }
  return principal.userId;
}
