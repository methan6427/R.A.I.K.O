import type { QueryResultRow } from "pg";
import {
  AgentCommand,
  type AgentSummary,
  type ConnectionStatus,
  type DeviceSummary,
} from "@raiko/shared-types";
import type { DatabaseClient } from "../../database/database.js";

export interface UpsertDeviceConnectionInput {
  id: string;
  userId?: string;
  name: string;
  platform: string;
  kind: "mobile" | "desktop";
  connectedAt: string;
  lastSeenAt: string;
}

export interface AgentConnectionInput {
  id: string;
  platform: string;
  supportedCommands: AgentCommand[];
  connectedAt: string;
  lastSeenAt: string;
  macAddress?: string;
}

/** An agent with its owner, for the server's own checks. The owner is never sent to clients. */
export type OwnedAgentSummary = AgentSummary & { ownerId: string | null };

/** What is known about an agent that may not be connected right now. */
export interface StoredAgent {
  id: string;
  name: string;
  macAddress: string | null;
  lastSeenAt: Date;
}

export interface EnrolledAgent {
  id: string;
  name: string;
  platform: string;
  credentialHash: string;
  enrolledAt: string;
}

export interface DevicesRepository {
  /** A new PC with its own credential, not yet on any account. */
  createAgent(agent: EnrolledAgent): Promise<void>;
  /** Forgets PCs that enrolled, were never added to an account and have not been seen since. */
  deleteUnclaimedAgents(lastSeenBefore: string): Promise<number>;
  upsertDeviceConnection(input: UpsertDeviceConnectionInput): Promise<DeviceSummary>;
  /** undefined when the PC was removed in the meantime. */
  markAgentConnected(input: AgentConnectionInput): Promise<OwnedAgentSummary | undefined>;
  /** undefined when there is no such agent, null when it has no owner. */
  getAgentOwner(agentId: string): Promise<string | null | undefined>;
  setAgentOwner(agentId: string, userId: string): Promise<void>;
  /** False when that account has no such PC. */
  renameAgent(agentId: string, userId: string, name: string): Promise<boolean>;
  /** Deletes the PC, which also ends its credential. False when that account has no such PC. */
  deleteAgent(agentId: string, userId: string): Promise<boolean>;
  deleteDevice(deviceId: string, userId: string): Promise<boolean>;
  /** An agent whether it is online or not; undefined when it never registered. */
  findAgent(agentId: string): Promise<StoredAgent | undefined>;
  reconcileStartupState(disconnectedAt: string): Promise<{
    devicesMarkedOffline: number;
    agentsMarkedOffline: number;
  }>;
  markHeartbeat(clientId: string, status: ConnectionStatus, sentAt: string): Promise<void>;
  markDeviceDisconnected(deviceId: string, disconnectedAt: string): Promise<void>;
  markAgentDisconnected(agentId: string, disconnectedAt: string): Promise<void>;
  /** Every PC on the account, online or not. */
  listAgentsOf(userId: string): Promise<AgentSummary[]>;
}

interface DeviceRow extends QueryResultRow {
  id: string;
  name: string;
  platform: string;
  kind: "mobile" | "desktop";
  status: ConnectionStatus;
  connected_at: string | Date;
  last_seen_at: string | Date;
}

interface AgentRow extends QueryResultRow {
  id: string;
  name: string;
  platform: string;
  status: ConnectionStatus;
  connected_at: string | Date;
  last_seen_at: string | Date;
  supported_commands: AgentCommand[] | null;
  mac_address?: string | null;
  user_id?: string | null;
}

export class PostgresDevicesRepository implements DevicesRepository {
  constructor(private readonly database: DatabaseClient) {}

  async reconcileStartupState(disconnectedAt: string): Promise<{
    devicesMarkedOffline: number;
    agentsMarkedOffline: number;
  }> {
    const devicesResult = await this.database.query(
      `
        UPDATE devices
        SET status = 'offline',
            disconnected_at = COALESCE(disconnected_at, $1),
            updated_at = NOW()
        WHERE status = 'online'
      `,
      [disconnectedAt],
    );
    const agentsResult = await this.database.query(
      `
        UPDATE agents
        SET status = 'offline',
            disconnected_at = COALESCE(disconnected_at, $1),
            updated_at = NOW()
        WHERE status = 'online'
      `,
      [disconnectedAt],
    );

    return {
      devicesMarkedOffline: devicesResult.rowCount ?? 0,
      agentsMarkedOffline: agentsResult.rowCount ?? 0,
    };
  }

  async upsertDeviceConnection(input: UpsertDeviceConnectionInput): Promise<DeviceSummary> {
    const result = await this.database.query<DeviceRow>(
      `
        INSERT INTO devices (
          id,
          user_id,
          name,
          platform,
          kind,
          status,
          connected_at,
          last_seen_at,
          disconnected_at,
          updated_at
        )
        VALUES ($1, $2, $3, $4, $5, 'online', $6, $7, NULL, NOW())
        ON CONFLICT (id)
        DO UPDATE SET
          user_id = COALESCE(EXCLUDED.user_id, devices.user_id),
          name = EXCLUDED.name,
          platform = EXCLUDED.platform,
          kind = EXCLUDED.kind,
          status = EXCLUDED.status,
          connected_at = EXCLUDED.connected_at,
          last_seen_at = EXCLUDED.last_seen_at,
          disconnected_at = NULL,
          updated_at = NOW()
        RETURNING id, name, platform, kind, status, connected_at, last_seen_at
      `,
      [
        input.id,
        input.userId ?? null,
        input.name,
        input.platform,
        input.kind,
        input.connectedAt,
        input.lastSeenAt,
      ],
    );

    return mapDeviceRow(result.rows[0]!);
  }

  async createAgent(agent: EnrolledAgent): Promise<void> {
    await this.database.query(
      `
        INSERT INTO agents (id, name, platform, status, supported_commands, connected_at, last_seen_at, credential_hash)
        VALUES ($1, $2, $3, 'offline', '[]', $4, $4, $5)
      `,
      [agent.id, agent.name, agent.platform, agent.enrolledAt, agent.credentialHash],
    );
  }

  async deleteUnclaimedAgents(lastSeenBefore: string): Promise<number> {
    const result = await this.database.query(
      `
        DELETE FROM agents
        WHERE user_id IS NULL
          AND credential_hash IS NOT NULL
          AND status = 'offline'
          AND last_seen_at < $1
      `,
      [lastSeenBefore],
    );
    return result.rowCount ?? 0;
  }

  async markAgentConnected(input: AgentConnectionInput): Promise<OwnedAgentSummary | undefined> {
    // The name stays as it is: the owner may have renamed the PC in the app.
    const result = await this.database.query<AgentRow>(
      `
        UPDATE agents
        SET platform = $2,
            status = 'online',
            supported_commands = $3,
            mac_address = COALESCE($4, mac_address),
            connected_at = $5,
            last_seen_at = $6,
            disconnected_at = NULL,
            updated_at = NOW()
        WHERE id = $1
        RETURNING id, name, platform, status, connected_at, last_seen_at, supported_commands, mac_address, user_id
      `,
      [
        input.id,
        input.platform,
        JSON.stringify(input.supportedCommands),
        input.macAddress ?? null,
        input.connectedAt,
        input.lastSeenAt,
      ],
    );

    const row = result.rows[0];
    return row ? mapAgentRow(row) : undefined;
  }

  async getAgentOwner(agentId: string): Promise<string | null | undefined> {
    const result = await this.database.query<{ user_id: string | null }>(`SELECT user_id FROM agents WHERE id = $1`, [
      agentId,
    ]);
    const row = result.rows[0];
    return row ? row.user_id : undefined;
  }

  async setAgentOwner(agentId: string, userId: string): Promise<void> {
    await this.database.query(`UPDATE agents SET user_id = $2, updated_at = NOW() WHERE id = $1`, [agentId, userId]);
  }

  async renameAgent(agentId: string, userId: string, name: string): Promise<boolean> {
    const result = await this.database.query<{ id: string }>(
      `UPDATE agents SET name = $3, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING id`,
      [agentId, userId, name],
    );
    return result.rows.length > 0;
  }

  async deleteAgent(agentId: string, userId: string): Promise<boolean> {
    const result = await this.database.query<{ id: string }>(
      `DELETE FROM agents WHERE id = $1 AND user_id = $2 RETURNING id`,
      [agentId, userId],
    );
    return result.rows.length > 0;
  }

  async deleteDevice(deviceId: string, userId: string): Promise<boolean> {
    const result = await this.database.query<{ id: string }>(
      `DELETE FROM devices WHERE id = $1 AND user_id = $2 RETURNING id`,
      [deviceId, userId],
    );
    return result.rows.length > 0;
  }

  async findAgent(agentId: string): Promise<StoredAgent | undefined> {
    const result = await this.database.query<{
      id: string;
      name: string;
      mac_address: string | null;
      last_seen_at: string | Date;
      disconnected_at: string | Date | null;
    }>(`SELECT id, name, mac_address, last_seen_at, disconnected_at FROM agents WHERE id = $1`, [agentId]);
    const row = result.rows[0];
    if (!row) {
      return undefined;
    }
    // After a server restart disconnected_at is the later of the two: it is when
    // the server found out, and the agent has only had since then to come back.
    const lastSeen = new Date(row.last_seen_at).getTime();
    const disconnected = row.disconnected_at ? new Date(row.disconnected_at).getTime() : 0;
    return {
      id: row.id,
      name: row.name,
      macAddress: row.mac_address,
      lastSeenAt: new Date(Math.max(lastSeen, disconnected)),
    };
  }

  async markHeartbeat(clientId: string, status: ConnectionStatus, sentAt: string): Promise<void> {
    const deviceResult = await this.database.query(
      `
        UPDATE devices
        SET status = $2, last_seen_at = $3, updated_at = NOW()
        WHERE id = $1
      `,
      [clientId, status, sentAt],
    );

    if (deviceResult.rowCount && deviceResult.rowCount > 0) {
      return;
    }

    await this.database.query(
      `
        UPDATE agents
        SET status = $2, last_seen_at = $3, updated_at = NOW()
        WHERE id = $1
      `,
      [clientId, status, sentAt],
    );
  }

  async markDeviceDisconnected(deviceId: string, disconnectedAt: string): Promise<void> {
    await this.database.query(
      `
        UPDATE devices
        SET status = 'offline',
            last_seen_at = $2,
            disconnected_at = $2,
            updated_at = NOW()
        WHERE id = $1
      `,
      [deviceId, disconnectedAt],
    );
  }

  async markAgentDisconnected(agentId: string, disconnectedAt: string): Promise<void> {
    await this.database.query(
      `
        UPDATE agents
        SET status = 'offline',
            last_seen_at = $2,
            disconnected_at = $2,
            updated_at = NOW()
        WHERE id = $1
      `,
      [agentId, disconnectedAt],
    );
  }

  async listAgentsOf(userId: string): Promise<AgentSummary[]> {
    // Rows without a credential are from before PCs had one; they can never connect again.
    // (COALESCE, not IS NOT NULL: pg-mem answers that one wrongly on an indexed column.)
    const result = await this.database.query<AgentRow>(
      `
        SELECT id, name, platform, status, connected_at, last_seen_at, supported_commands, mac_address
        FROM agents
        WHERE user_id = $1 AND COALESCE(credential_hash, '') <> ''
        ORDER BY name, id
      `,
      [userId],
    );

    return result.rows.map((row) => {
      const { ownerId: _ownerId, ...agent } = mapAgentRow(row);
      return agent;
    });
  }
}

function mapDeviceRow(row: DeviceRow): DeviceSummary {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    kind: row.kind,
    status: row.status,
    connectedAt: toIsoString(row.connected_at),
    lastSeenAt: toIsoString(row.last_seen_at),
  };
}

function mapAgentRow(row: AgentRow): OwnedAgentSummary {
  return {
    ownerId: row.user_id ?? null,
    id: row.id,
    name: row.name,
    platform: row.platform,
    status: row.status,
    connectedAt: toIsoString(row.connected_at),
    lastSeenAt: toIsoString(row.last_seen_at),
    supportedCommands: normalizeSupportedCommands(row.supported_commands),
    ...(row.mac_address ? { macAddress: row.mac_address } : {}),
  };
}

function normalizeSupportedCommands(value: AgentCommand[] | null): AgentCommand[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is AgentCommand => Object.values(AgentCommand).includes(item));
}

function toIsoString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}
