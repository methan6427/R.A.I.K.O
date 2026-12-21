import { randomBytes } from "node:crypto";

export function generateAPIKey(): string {
  return "sk_" + randomBytes(32).toString("hex");
}
