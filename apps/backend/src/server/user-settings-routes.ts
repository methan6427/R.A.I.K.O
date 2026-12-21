import type { FastifyInstance } from "fastify";
import type { PostgresDatabase } from "../database/database.js";
import type { ModuleContainer } from "./module-container.js";
import { PC_NOT_FOUND } from "./errors.js";
import { parseSettingsPatch, UserSettingsStore } from "../modules/settings/user-settings.js";
import { requireUser } from "./routes.js";

/** GET and PUT /api/settings: the signed-in account's own settings. */
export function registerUserSettingsRoutes(
  app: FastifyInstance,
  modules: ModuleContainer,
  database: PostgresDatabase,
  store: UserSettingsStore = new UserSettingsStore(database),
): void {
  app.get("/api/settings", async (request, reply) => {
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }

    return { settings: await store.get(userId) };
  });

  app.put<{ Body: unknown }>("/api/settings", async (request, reply) => {
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }

    const parsed = parseSettingsPatch(request.body);
    if ("error" in parsed) {
      return reply.code(400).send({ error: parsed.error });
    }

    const agentId = parsed.patch.defaultAgentId;
    if (agentId && !(await modules.devices.ownsAgent(userId, agentId))) {
      return reply.code(400).send({ error: PC_NOT_FOUND });
    }

    return { settings: await store.update(userId, parsed.patch) };
  });
}
