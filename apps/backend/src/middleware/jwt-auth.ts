import type { FastifyRequest, FastifyReply } from "fastify";
import { verifyJWT, type JwtPayload } from "../utils/jwt.js";
import { NOT_SIGNED_IN } from "../server/errors.js";

declare module "fastify" {
  interface FastifyRequest {
    authUser?: JwtPayload;
  }
}

export async function jwtAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const authHeader = request.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    reply.code(401).send({ error: NOT_SIGNED_IN });
    return;
  }

  const token = authHeader.slice(7);
  const payload = verifyJWT(token);
  if (!payload) {
    reply.code(401).send({ error: "Your sign-in has ended. Sign in again." });
    return;
  }

  request.authUser = payload;
}
