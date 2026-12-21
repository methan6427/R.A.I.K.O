import { createHash, randomBytes } from "node:crypto";

const PREFIX = "raiko_pc_";

/** 256 random bits, so a plain SHA-256 of it is enough: there is nothing to guess. */
export function newAgentCredential(): string {
  return PREFIX + randomBytes(32).toString("base64url");
}

export function isAgentCredential(token: string): boolean {
  return token.startsWith(PREFIX);
}

export function hashAgentCredential(credential: string): string {
  return createHash("sha256").update(credential).digest("hex");
}

/** Chosen by the server, so nobody can register under the ID of someone else's PC. */
export function newAgentId(): string {
  return `pc-${randomBytes(8).toString("hex")}`;
}

export function isAgentId(id: string): boolean {
  return /^pc-[0-9a-f]{16}$/.test(id);
}
