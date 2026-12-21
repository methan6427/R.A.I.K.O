import type { FastifyInstance } from "fastify";
import type { PostgresDatabase } from "../database/database.js";
import { ClaimCodes, normalizeClaimCode } from "../modules/devices/claim-codes.js";
import { bearerToken, resolvePrincipal } from "../modules/auth/principal.js";
import { NOT_SIGNED_IN } from "./errors.js";
import type { ModuleContainer } from "./module-container.js";
import { requireUser } from "./routes.js";

// Per address: a code has ~850 billion values, and this keeps guessing hopeless.
const CLAIM_LIMIT = { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } };
const ENROLL_LIMIT = { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } };
const ISSUE_LIMIT = { config: { rateLimit: { max: 20, timeWindow: "15 minutes" } } };

const REFUSALS = {
  unknown: { status: 404, message: "That code isn't valid. Check it and try again." },
  used: { status: 410, message: "That code was already used. Show a new one on the PC." },
  expired: { status: 410, message: "That code has expired. Show a new one on the PC." },
} as const;

/**
 * Adding a PC. The agent enrolls by itself and gets its own secret, which only
 * lets it speak for that PC. It then asks for a short-lived code and shows it as
 * a QR code; a signed-in phone sends the code back and the PC joins its account.
 */
export function registerClaimRoutes(
  app: FastifyInstance,
  modules: ModuleContainer,
  database: PostgresDatabase,
  claimCodes: ClaimCodes = new ClaimCodes(database),
): void {
  app.post<{ Body: { name?: unknown; platform?: unknown } }>("/api/agents/enroll", ENROLL_LIMIT, async (request, reply) => {
    const name = shortText(request.body?.name, 60) ?? "My PC";
    const platform = shortText(request.body?.platform, 20) ?? "unknown";
    return reply.code(201).send(await modules.devices.enrollAgent({ name, platform }));
  });

  app.post("/api/agents/claim-code", ISSUE_LIMIT, async (request, reply) => {
    const principal = await resolvePrincipal(bearerToken(request.headers.authorization), database);
    if (principal?.kind !== "agent") {
      return reply.code(401).send({ error: NOT_SIGNED_IN });
    }

    // Once a PC is on an account, whoever sees its screen must not be able to
    // take it. Its owner removes it in the app first.
    const { agentId } = principal;
    if ((await modules.devices.agentOwner(agentId)) !== null) {
      return { agentId, owned: true };
    }
    return reply.code(201).send({ agentId, owned: false, ...(await claimCodes.issue(agentId)) });
  });

  app.post<{ Body: { code?: unknown } }>("/api/claims", CLAIM_LIMIT, async (request, reply) => {
    const userId = await requireUser(database, request, reply);
    if (!userId) {
      return;
    }

    const code = typeof request.body?.code === "string" ? request.body.code : "";
    if (normalizeClaimCode(code).length === 0) {
      return reply.code(400).send({ message: "Enter the code shown on the PC." });
    }

    const outcome = await claimCodes.redeem(code, userId);
    if (!outcome.ok) {
      const refusal = REFUSALS[outcome.reason];
      return reply.code(refusal.status).send({ message: refusal.message });
    }

    await modules.devices.claimAgent(outcome.agentId, userId);
    const agents = await modules.devices.listAgents(userId);
    const agent = agents.find((candidate) => candidate.id === outcome.agentId) ?? { id: outcome.agentId };
    return { agent, message: `${"name" in agent ? agent.name : agent.id} is now on your account.` };
  });
}

function shortText(value: unknown, maxLength: number): string | undefined {
  const text = typeof value === "string" ? value.trim().slice(0, maxLength) : "";
  return text.length > 0 ? text : undefined;
}
