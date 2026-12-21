import type { FastifyRequest, FastifyReply } from "fastify";
import { verifyJWT, type JwtPayload } from "../utils/jwt.js";

declare module "fastify" {
  interface FastifyRequest {
    authUser?: JwtPayload;
  }
}

export async function jwtAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const authHeader = request.headers.authorization;
  if (!authHeader?.startsWith("Bearer ")) {
    reply.code(401).send({ error: "Unauthorized" });
    return;
  }

  const token = authHeader.slice(7);
  const payload = verifyJWT(token);
  if (!payload) {
    reply.code(401).send({ error: "Invalid or expired token" });
    return;
  }

  request.authUser = payload;
}
