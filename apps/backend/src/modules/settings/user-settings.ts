import type { QueryResultRow } from "pg";
import type { DatabaseClient } from "../../database/database.js";

/** The settings that follow an account from phone to phone. */
export interface UserSettings {
  /** Ask before running a voice command. */
  confirmBeforeExecute: boolean;
  /** How long the voice assistant listens, in seconds. */
  listeningTimeoutSeconds: number;
  /** The PC that commands go to when none is picked. */
  defaultAgentId: string | null;
}

export const DEFAULT_USER_SETTINGS: Readonly<UserSettings> = Object.freeze({
  confirmBeforeExecute: true,
  listeningTimeoutSeconds: 10,
  defaultAgentId: null,
});

export const LISTENING_TIMEOUT_RANGE = { min: 3, max: 60 } as const;

export type SettingsPatch = Partial<UserSettings>;

/** Checks a change sent by the app; the error is written for the person using it. */
export function parseSettingsPatch(body: unknown): { patch: SettingsPatch } | { error: string } {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { error: "Send the settings to change as a JSON object." };
  }

  const patch: SettingsPatch = {};
  for (const [key, value] of Object.entries(body)) {
    switch (key) {
      case "confirmBeforeExecute":
        if (typeof value !== "boolean") {
          return { error: "confirmBeforeExecute must be true or false." };
        }
        patch.confirmBeforeExecute = value;
        break;
      case "listeningTimeoutSeconds": {
        const { min, max } = LISTENING_TIMEOUT_RANGE;
        if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
          return { error: `listeningTimeoutSeconds must be a whole number from ${min} to ${max}.` };
        }
        patch.listeningTimeoutSeconds = value;
        break;
      }
      case "defaultAgentId":
        if (value !== null && (typeof value !== "string" || value.trim() === "")) {
          return { error: "defaultAgentId must be a PC's id, or null for none." };
        }
        patch.defaultAgentId = value === null ? null : value.trim();
        break;
      default:
        return { error: `"${key}" isn't a setting.` };
    }
  }

  return { patch };
}

interface SettingsRow extends QueryResultRow {
  settings: unknown;
}

export class UserSettingsStore {
  constructor(private readonly database: DatabaseClient) {}

  async get(userId: string): Promise<UserSettings> {
    const result = await this.database.query<SettingsRow>(`SELECT settings FROM user_settings WHERE user_id = $1`, [
      userId,
    ]);
    return withDefaults(result.rows[0]?.settings);
  }

  async update(userId: string, patch: SettingsPatch): Promise<UserSettings> {
    const next: UserSettings = { ...(await this.get(userId)), ...patch };
    await this.database.query(
      `
        INSERT INTO user_settings (user_id, settings, updated_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (user_id)
        DO UPDATE SET settings = EXCLUDED.settings, updated_at = NOW()
      `,
      [userId, JSON.stringify(next)],
    );
    return next;
  }
}

/** Stored settings over the defaults, so a setting added later has a value for everyone. */
function withDefaults(stored: unknown): UserSettings {
  const value = typeof stored === "string" ? (JSON.parse(stored) as unknown) : stored;
  const parsed = parseSettingsPatch(value ?? {});
  return { ...DEFAULT_USER_SETTINGS, ...("patch" in parsed ? parsed.patch : {}) };
}
