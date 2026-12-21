import Fastify, { type FastifyRequest } from "fastify";
import rateLimit from "@fastify/rate-limit";
import { Logger } from "../core/logger.js";
import type { BackendConfig } from "../config/env.js";
import { createLogger } from "../core/logger.js";
import { createPostgresDatabase, type PostgresDatabase } from "../database/database.js";
import { registerRoutes } from "./routes.js";
import { attachWebSocketGateway } from "./websocket-gateway.js";
import { ModuleContainer } from "./module-container.js";
import { createGmailMailer, type Mailer } from "../utils/email.js";
import { installErrorHandlers, tooManyRequests } from "./errors.js";

export async function createApp(
  config: BackendConfig,
  dependencies: {
    logger?: Logger;
    database?: PostgresDatabase;
    mailer?: Mailer;
  } = {},
) {
  const logger = dependencies.logger ?? createLogger("backend", config.logLevel);
  const database = dependencies.database ?? createPostgresDatabase(config.database, logger);
  const app = Fastify({
    logger: false,
    // Honour X-Forwarded-For so per-IP rate limits see the real client behind the
    // host's proxy. Only there: reached directly, anyone could invent a new address
    // for every guess.
    trustProxy: config.environment === "production",
  });

  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: "1 minute",
    // Health checks (Docker, Coolify, uptime monitors) and the WebSocket upgrade
    // path must never be limited.
    allowList: (request: FastifyRequest) => request.url === "/health" || request.url.startsWith("/ws"),
    keyGenerator: (request) => request.ip,
    // Plain words and the wait, as well as the Retry-After header the plugin adds.
    errorResponseBuilder: (_request, context) => tooManyRequests(context.ttl),
  });
  installErrorHandlers(app, logger.child("http"));

  await database.ensureReady({
    runMigrations: config.runMigrations,
  });
  const modules = await ModuleContainer.create(config, { database, logger });
  const mailer = dependencies.mailer ?? createGmailMailer(logger.child("mailer"));
  await registerRoutes(app, modules, database, mailer);

  app.addHook("onClose", async () => modules.commands.stop());
  if (!dependencies.database) {
    app.addHook("onClose", async () => {
      await database.close();
    });
  }

  return {
    app,
    modules,
    logger,
    database,
    attachGateway() {
      attachWebSocketGateway(app.server, modules, logger.child("ws-gateway"), database);
    },
  };
}
