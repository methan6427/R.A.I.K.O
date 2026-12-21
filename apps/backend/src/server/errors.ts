import type { FastifyError, FastifyInstance } from "fastify";
import type { Logger } from "../core/logger.js";

/**
 * Every error the API sends is `{ error: "<plain words>" }`, written for the
 * person using the app, never a stack trace or a database message.
 */

export const NOT_SIGNED_IN = "Your sign-in has ended. Sign in again.";
/** The same words for a PC that does not exist and one on another account. */
export const PC_NOT_FOUND = "That PC isn't on your account.";
export const SERVER_FAILED = "Something went wrong on the RAIKO server. Try again in a moment.";

/** "Try again in 40 seconds." / "Try again in 2 minutes." */
export function retryIn(seconds: number): string {
  const whole = Math.max(1, Math.ceil(seconds));
  if (whole < 60) {
    return `Try again in ${whole} ${whole === 1 ? "second" : "seconds"}.`;
  }
  const minutes = Math.ceil(whole / 60);
  return `Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`;
}

/** What @fastify/rate-limit throws when a limit is reached (see its errorResponseBuilder). */
export function tooManyRequests(ttlMs: number) {
  const retryAfterSeconds = Math.max(1, Math.ceil(ttlMs / 1000));
  return {
    statusCode: 429,
    error: `Too many requests. ${retryIn(retryAfterSeconds)}`,
    retryAfterSeconds,
  };
}

type ApiError = FastifyError & { error?: unknown; retryAfterSeconds?: number };

/** Must run before the routes are registered: each route keeps the handler it was registered with. */
export function installErrorHandlers(app: FastifyInstance, logger: Logger): void {
  app.setErrorHandler((failure: ApiError, request, reply) => {
    const status = typeof failure.statusCode === "number" ? failure.statusCode : 500;

    if (status === 429) {
      return reply.code(429).send({
        error: typeof failure.error === "string" ? failure.error : `Too many requests. ${retryIn(60)}`,
        retryAfterSeconds: failure.retryAfterSeconds,
      });
    }

    if (status >= 500) {
      logger.error("Request failed", {
        method: request.method,
        url: request.url,
        error: failure instanceof Error ? failure.stack ?? failure.message : String(failure),
      });
      return reply.code(status).send({ error: SERVER_FAILED });
    }

    if (failure.validation) {
      return reply.code(400).send({ error: `Some of the details sent were not valid: ${failure.message}.` });
    }
    if (failure.code === "FST_ERR_CTP_INVALID_JSON_BODY" || failure instanceof SyntaxError) {
      return reply.code(400).send({ error: "The request body isn't valid JSON." });
    }
    if (failure.code === "FST_ERR_CTP_EMPTY_JSON_BODY") {
      return reply.code(400).send({ error: "The request has no body. Send the details as JSON." });
    }
    if (status === 413) {
      return reply.code(413).send({ error: "That request is too large." });
    }
    return reply.code(status).send({ error: failure.message || "The server refused the request." });
  });

  app.setNotFoundHandler((request, reply) => {
    const path = request.url.split("?")[0];
    reply.code(404).send({
      error: `The RAIKO server has no ${request.method} ${path}. The app and the server may be different versions.`,
    });
  });
}
