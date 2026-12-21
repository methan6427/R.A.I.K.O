import type { FastifyInstance } from "fastify";
import type { PostgresDatabase } from "../database/database.js";
import { parseSettingsPatch, UserSettingsStore } from "../modules/settings/user-settings.js";
import type { ModuleContainer } from "./module-container.js";
import { ensureAuthorized } from "./routes.js";

const ACCOUNT_ONLY = "Settings belong to an account. Sign in to an account to use them.";

/** GET and PUT /api/settings: the signed-in account's own settings. */
export function registerUserSettingsRoutes(
  app: FastifyInstance,
  modules: ModuleContainer,
  database: PostgresDatabase,
  store: UserSettingsStore = new UserSettingsStore(database),
): void {
  app.get("/api/settings", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }
    if (principal.kind !== "user") {
      return reply.code(403).send({ error: ACCOUNT_ONLY });
    }

    return { settings: await store.get(principal.userId) };
  });

  app.put<{ Body: unknown }>("/api/settings", async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }
    if (principal.kind !== "user") {
      return reply.code(403).send({ error: ACCOUNT_ONLY });
    }

    const parsed = parseSettingsPatch(request.body);
    if ("error" in parsed) {
      return reply.code(400).send({ error: parsed.error });
    }

    const agentId = parsed.patch.defaultAgentId;
    if (agentId && !(await modules.devices.canAccessAgent(principal, agentId))) {
      return reply.code(400).send({ error: "That PC isn't on your account." });
    }

    return { settings: await store.update(principal.userId, parsed.patch) };
  });
}
