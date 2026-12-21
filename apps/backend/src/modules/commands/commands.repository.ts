import type { QueryResultRow } from "pg";
import type {
  AgentCommand,
  CommandLogEntry,
  CommandResultPayload,
  CommandExecutionStatus,
} from "@raiko/shared-types";
import type { DatabaseClient, TransactionalDatabaseClient } from "../../database/database.js";

export interface PendingCommandRecord {
  commandId: string;
  sourceDeviceId: string;
  targetAgentId: string;
  action: AgentCommand;
  args?: Record<string, unknown>;
  createdAt: string;
}

export interface CommandResultRecord {
  commandId: string;
  agentId: string;
  action: AgentCommand;
  status: Extract<CommandExecutionStatus, "success" | "failed">;
  output: string;
  completedAt: string;
}

export interface CommandsRepository {
  /** False when the id was already used: a command is never replaced by another. */
  storePending(command: PendingCommandRecord): Promise<boolean>;
  /** Marks a command as received by its agent. True only the first time. */
  markDelivered(commandId: string, agentId: string, at: string): Promise<boolean>;
  /** Commands for this agent, sent after `since`, that it has not confirmed. Oldest first. */
  listUndelivered(agentId: string, since: string): Promise<PendingCommandRecord[]>;
  /** Fails every command sent at or before `before` that never reached its agent. */
  expireUndelivered(before: string, output: string, completedAt: string): Promise<number>;
  /** The outcome of a command the server settled itself. */
  recordOutcome(result: CommandResultRecord): Promise<void>;
  recordResult(result: CommandResultPayload): Promise<boolean>;
  /** With ownerId, only commands sent to that account's agents. */
  listRecent(limit: number, ownerId?: string): Promise<CommandLogEntry[]>;
}

interface CommandLogRow extends QueryResultRow {
  command_id: string;
  source_device_id: string;
  target_agent_id: string;
  action: AgentCommand;
  status: CommandExecutionStatus;
  args_json: Record<string, unknown> | null;
  created_at: string | Date;
  output: string | null;
  completed_at: string | Date | null;
}

/** The Postgres error for an id that is already in the table. */
const UNIQUE_VIOLATION = "23505";

export class PostgresCommandsRepository implements CommandsRepository {
  constructor(private readonly database: TransactionalDatabaseClient) {}

  async storePending(command: PendingCommandRecord): Promise<boolean> {
    try {
      await this.database.query(
        `
          INSERT INTO commands (
            command_id,
            source_device_id,
            target_agent_id,
            action,
            status,
            args_json,
            created_at,
            updated_at
          )
          VALUES ($1, $2, $3, $4, 'pending', $5, $6, $6)
        `,
        [
          command.commandId,
          command.sourceDeviceId,
          command.targetAgentId,
          command.action,
          command.args ?? null,
          command.createdAt,
        ],
      );
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === UNIQUE_VIOLATION) {
        return false;
      }
      throw error;
    }
  }

  async markDelivered(commandId: string, agentId: string, at: string): Promise<boolean> {
    const result = await this.database.query(
      `
        UPDATE commands
        SET delivered_at = $3, updated_at = $3
        WHERE command_id = $1 AND target_agent_id = $2 AND delivered_at IS NULL AND status = 'pending'
        RETURNING command_id
      `,
      [commandId, agentId, at],
    );
    return result.rows.length > 0;
  }

  async listUndelivered(agentId: string, since: string): Promise<PendingCommandRecord[]> {
    const result = await this.database.query<CommandLogRow>(
      `
        SELECT command_id, source_device_id, target_agent_id, action, args_json, created_at
        FROM commands
        WHERE target_agent_id = $1 AND status = 'pending' AND delivered_at IS NULL AND created_at > $2
        ORDER BY created_at ASC
      `,
      [agentId, since],
    );
    return result.rows.map((row) => ({
      commandId: row.command_id,
      sourceDeviceId: row.source_device_id,
      targetAgentId: row.target_agent_id,
      action: row.action,
      createdAt: toIsoString(row.created_at),
      ...(row.args_json ? { args: row.args_json } : {}),
    }));
  }

  async expireUndelivered(before: string, output: string, completedAt: string): Promise<number> {
    return this.database.transaction(async (client) => {
      const expired = await client.query<{ command_id: string; target_agent_id: string; action: AgentCommand }>(
        `
          UPDATE commands
          SET status = 'failed', updated_at = $2
          WHERE status = 'pending' AND delivered_at IS NULL AND created_at <= $1
          RETURNING command_id, target_agent_id, action
        `,
        [before, completedAt],
      );
      for (const row of expired.rows) {
        await upsertCommandResult(client, {
          commandId: row.command_id,
          agentId: row.target_agent_id,
          action: row.action,
          status: "failed",
          output,
          completedAt,
        });
      }
      return expired.rows.length;
    });
  }

  async recordOutcome(result: CommandResultRecord): Promise<void> {
    await this.applyCommandResult(result);
  }

  async recordResult(result: CommandResultPayload): Promise<boolean> {
    return this.applyCommandResult(result);
  }

  async listRecent(limit: number, ownerId?: string): Promise<CommandLogEntry[]> {
    const result = await this.database.query<CommandLogRow>(
      `
        SELECT
          commands.command_id,
          commands.source_device_id,
          commands.target_agent_id,
          commands.action,
          commands.status,
          commands.args_json,
          commands.created_at,
          command_results.output,
          command_results.completed_at
        FROM commands
        LEFT JOIN command_results
          ON command_results.command_id = commands.command_id
        ${ownerId ? "JOIN agents ON agents.id = commands.target_agent_id AND agents.user_id = $2" : ""}
        ORDER BY commands.created_at DESC
        LIMIT $1
      `,
      ownerId ? [limit, ownerId] : [limit],
    );

    return result.rows.map((row) => ({
      commandId: row.command_id,
      sourceDeviceId: row.source_device_id,
      targetAgentId: row.target_agent_id,
      action: row.action,
      status: row.status,
      createdAt: toIsoString(row.created_at),
      ...(row.args_json ? { args: row.args_json } : {}),
      ...(row.output ? { output: row.output } : {}),
      ...(row.completed_at ? { completedAt: toIsoString(row.completed_at) } : {}),
    }));
  }

  private async applyCommandResult(result: CommandResultRecord): Promise<boolean> {
    return this.database.transaction(async (client) => {
      const updateResult = await client.query(
        `
          UPDATE commands
          SET status = $2, updated_at = $3
          WHERE command_id = $1
        `,
        [result.commandId, result.status, result.completedAt],
      );

      if (updateResult.rowCount === 0) {
        return false;
      }

      await upsertCommandResult(client, result);
      return true;
    });
  }
}

async function upsertCommandResult(client: DatabaseClient, result: CommandResultRecord): Promise<void> {
  await client.query(
    `
      INSERT INTO command_results (
        command_id,
        agent_id,
        action,
        status,
        output,
        completed_at,
        created_at,
        updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
      ON CONFLICT (command_id)
      DO UPDATE SET
        agent_id = EXCLUDED.agent_id,
        action = EXCLUDED.action,
        status = EXCLUDED.status,
        output = EXCLUDED.output,
        completed_at = EXCLUDED.completed_at,
        updated_at = NOW()
    `,
    [
      result.commandId,
      result.agentId,
      result.action,
      result.status,
      result.output,
      result.completedAt,
    ],
  );
}

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
