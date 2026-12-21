import { createHash, randomInt } from "node:crypto";
import type { DatabaseClient } from "../../database/database.js";

/** No 0/O, 1/I/L: the code is also typed by hand when the camera can't read it. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;
export const CLAIM_CODE_TTL_MS = 10 * 60 * 1000;

export interface IssuedClaimCode {
  /** Shown as XXXX-XXXX; dashes and case don't matter when it is typed back. */
  code: string;
  expiresAt: string;
}

export type ClaimOutcome =
  | { ok: true; agentId: string }
  | { ok: false; reason: "unknown" | "used" | "expired" };

export function normalizeClaimCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function hashCode(code: string): string {
  return createHash("sha256").update(normalizeClaimCode(code)).digest("hex");
}

function newCode(): string {
  let code = "";
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    code += ALPHABET[randomInt(ALPHABET.length)];
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

export class ClaimCodes {
  constructor(
    private readonly database: DatabaseClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** A fresh code for the PC; any code it showed before stops working. */
  async issue(agentId: string): Promise<IssuedClaimCode> {
    const code = newCode();
    const expiresAt = new Date(this.now().getTime() + CLAIM_CODE_TTL_MS);
    await this.database.query(`DELETE FROM agent_claim_codes WHERE agent_id = $1 AND used_at IS NULL`, [agentId]);
    await this.database.query(
      `INSERT INTO agent_claim_codes (agent_id, code_hash, expires_at) VALUES ($1, $2, $3)`,
      [agentId, hashCode(code), expiresAt.toISOString()],
    );
    return { code, expiresAt: expiresAt.toISOString() };
  }

  /** Uses the code up. Only one caller can win it, even when two scan at once. */
  async redeem(code: string, userId: string): Promise<ClaimOutcome> {
    const codeHash = hashCode(code);
    const now = this.now().toISOString();
    const won = await this.database.query<{ agent_id: string }>(
      `
        UPDATE agent_claim_codes
        SET used_at = $2, used_by = $3
        WHERE code_hash = $1 AND used_at IS NULL AND expires_at > $2
        RETURNING agent_id
      `,
      [codeHash, now, userId],
    );
    const row = won.rows[0];
    if (row) {
      return { ok: true, agentId: row.agent_id };
    }

    const existing = await this.database.query<{ used_at: Date | string | null }>(
      `SELECT used_at FROM agent_claim_codes WHERE code_hash = $1`,
      [codeHash],
    );
    const found = existing.rows[0];
    if (!found) {
      return { ok: false, reason: "unknown" };
    }
    return { ok: false, reason: found.used_at ? "used" : "expired" };
  }
}
