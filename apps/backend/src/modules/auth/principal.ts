import type { DatabaseClient } from "../../database/database.js";
import { verifyJWT } from "../../utils/jwt.js";
import { hashAgentCredential, isAgentCredential } from "../devices/agent-credential.js";

/**
 * Who is behind a socket or request. There is no shared token and no account
 * that sees everything:
 * - user: signed in. Sees and commands only the PCs on their own account.
 * - agent: one PC, with the secret it got when it enrolled. Speaks only for itself.
 */
export type Principal =
  | { readonly kind: "user"; readonly userId: string }
  | { readonly kind: "agent"; readonly agentId: string };

/** The token in `Authorization: Bearer <token>`, the only place one is accepted. */
export function bearerToken(authorization: string | undefined): string | undefined {
  const token = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length).trim() : "";
  return token.length > 0 ? token : undefined;
}

/** null when the token is missing, expired, or belongs to a PC that was removed. */
export async function resolvePrincipal(
  token: string | undefined,
  database: DatabaseClient,
): Promise<Principal | null> {
  if (!token) {
    return null;
  }

  if (isAgentCredential(token)) {
    // A database failure is thrown, not answered with "not signed in": the PC
    // would throw its good secret away.
    const result = await database.query<{ id: string }>(`SELECT id FROM agents WHERE credential_hash = $1`, [
      hashAgentCredential(token),
    ]);
    const agentId = result.rows[0]?.id;
    return agentId ? { kind: "agent", agentId } : null;
  }

  const claims = verifyJWT(token);
  return claims ? { kind: "user", userId: claims.userId } : null;
}
