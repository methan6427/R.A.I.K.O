import type { DatabaseClient } from "../../database/database.js";
import { verifyJWT } from "../../utils/jwt.js";
import type { AuthModule } from "./auth.module.js";

/**
 * Who is behind a socket or request.
 * - user: signed in (JWT) or an agent using its owner's API key. Sees only what it owns.
 * - operator: the shared RAIKO_AUTH_TOKEN, as before accounts. Sees everything.
 */
export type Principal = { readonly kind: "operator" } | { readonly kind: "user"; readonly userId: string };

export const OPERATOR: Principal = Object.freeze({ kind: "operator" });

export function userPrincipal(userId: string): Principal {
  return { kind: "user", userId };
}

/** The owner to record for something this principal creates; operators leave it as it is. */
export function ownerIdOf(principal: Principal): string | undefined {
  return principal.kind === "user" ? principal.userId : undefined;
}

export function canAccess(principal: Principal, ownerId: string | null | undefined): boolean {
  return principal.kind === "operator" || (ownerId !== null && ownerId !== undefined && ownerId === principal.userId);
}

/** Same key for principals that see the same things, to share one snapshot between sockets. */
export function principalKey(principal: Principal): string {
  return principal.kind === "operator" ? "operator" : `user:${principal.userId}`;
}

/**
 * Order matters: a JWT or API key names a user even when the shared token is
 * switched off (development accepts any token as the operator).
 */
export async function resolvePrincipal(
  token: string | undefined,
  dependencies: { auth: AuthModule; database?: DatabaseClient | undefined },
): Promise<Principal | null> {
  if (token) {
    const claims = verifyJWT(token);
    if (claims) {
      return userPrincipal(claims.userId);
    }

    if (token.startsWith("sk_") && dependencies.database) {
      const result = await dependencies.database
        .query<{ user_id: string }>(`SELECT user_id FROM auth_keys WHERE api_key = $1 AND revoked_at IS NULL`, [token])
        .catch(() => null);
      const userId = result?.rows[0]?.user_id;
      if (userId) {
        return userPrincipal(userId);
      }
    }
  }

  return dependencies.auth.validateToken(token) ? OPERATOR : null;
}
