import type { FastifyInstance } from "fastify";
import type { PostgresDatabase } from "../database/database.js";
import { ClaimCodes, normalizeClaimCode } from "../modules/devices/claim-codes.js";
import { userPrincipal } from "../modules/auth/principal.js";
import type { ModuleContainer } from "./module-container.js";
import { ensureAuthorized } from "./routes.js";

// Per address: a code has ~850 billion values, and this keeps guessing hopeless.
const CLAIM_LIMIT = { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } };
const ISSUE_LIMIT = { config: { rateLimit: { max: 20, timeWindow: "15 minutes" } } };

const REFUSALS = {
  unknown: { status: 404, message: "That code isn't valid. Check it and try again." },
  used: { status: 410, message: "That code was already used. Show a new one on the PC." },
  expired: { status: 410, message: "That code has expired. Show a new one on the PC." },
} as const;

/**
 * Claiming a PC: the agent asks for a short-lived code and shows it as a QR
 * code; a signed-in phone sends the code back and the PC becomes its account's.
 */
export function registerClaimRoutes(
  app: FastifyInstance,
  modules: ModuleContainer,
  database: PostgresDatabase,
  claimCodes: ClaimCodes = new ClaimCodes(database),
): void {
  app.post<{ Params: { agentId: string } }>("/api/agents/:agentId/claim-code", ISSUE_LIMIT, async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }

    const { agentId } = request.params;
    if (!(await modules.devices.agentExists(agentId)) || !(await modules.devices.canAccessAgent(principal, agentId))) {
      return reply.code(404).send({ message: `Agent ${agentId} not found.` });
    }

    const issued = await claimCodes.issue(agentId);
    const owned = (await modules.devices.agentOwner(agentId)) !== null;
    return reply.code(201).send({ agentId, ...issued, owned });
  });

  app.post<{ Body: { code?: unknown } }>("/api/claims", CLAIM_LIMIT, async (request, reply) => {
    const principal = await ensureAuthorized(modules, database, request, reply);
    if (!principal) {
      return;
    }
    if (principal.kind !== "user") {
      return reply.code(403).send({ message: "Sign in to an account to claim a PC." });
    }

    const code = typeof request.body?.code === "string" ? request.body.code : "";
    if (normalizeClaimCode(code).length === 0) {
      return reply.code(400).send({ message: "Enter the code shown on the PC." });
    }

    const outcome = await claimCodes.redeem(code, principal.userId);
    if (!outcome.ok) {
      const refusal = REFUSALS[outcome.reason];
      return reply.code(refusal.status).send({ message: refusal.message });
    }

    await modules.devices.claimAgent(outcome.agentId, principal.userId);
    const agents = await modules.devices.listAgents(userPrincipal(principal.userId));
    const agent = agents.find((candidate) => candidate.id === outcome.agentId) ?? { id: outcome.agentId };
    return { agent, message: `${"name" in agent ? agent.name : agent.id} is now on your account.` };
  });
}
