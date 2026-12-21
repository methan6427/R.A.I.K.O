import type WebSocket from "ws";
import {
  AgentCommand,
} from "@raiko/shared-types";
import type {
  AgentRegisterPayload,
  AgentSummary,
  ConnectionStatus,
  DeviceRegisterPayload,
  DeviceSummary,
} from "@raiko/shared-types";
import { Logger } from "../../core/logger.js";
import { DeviceRegistry } from "./device-registry.js";
import type { DevicesRepository } from "./devices.repository.js";
import { canAccess, OPERATOR, ownerIdOf, type Principal } from "../auth/principal.js";

export type RegistrationResult = { ok: true } | { ok: false; message: string };

export class DevicesModule {
  private readonly changeListeners = new Set<() => void>();

  constructor(
    private readonly repository: DevicesRepository,
    private readonly registry: DeviceRegistry,
    private readonly defaultUserId: string,
    private readonly logger: Logger,
  ) {}

  async reconcileStartupState(): Promise<void> {
    const reconciliation = await this.repository.reconcileStartupState(new Date().toISOString());

    this.logger.info("Reconciled persisted connection state on startup", reconciliation);
  }

  async registerDevice(
    payload: DeviceRegisterPayload,
    socket: WebSocket,
    principal: Principal = OPERATOR,
  ): Promise<void> {
    const ownerId = ownerIdOf(principal);
    this.registry.registerDevice({
      id: payload.deviceId,
      name: payload.name,
      platform: payload.platform,
      kind: payload.kind,
      socket,
      ownerId: ownerId ?? null,
    });

    const now = new Date().toISOString();
    await this.repository.upsertDeviceConnection({
      id: payload.deviceId,
      // A phone belongs to whoever signed in on it last.
      userId: ownerId ?? this.defaultUserId,
      name: payload.name,
      platform: payload.platform,
      kind: payload.kind,
      connectedAt: now,
      lastSeenAt: now,
    });

    // Auto-create companion agent for this device
    await this.registerCompanionAgent(payload.deviceId, payload.name, payload.platform, now, ownerId);

    this.logger.info("Device registered", {
      deviceId: payload.deviceId,
      platform: payload.platform,
      kind: payload.kind,
    });
  }

  async registerAgent(
    payload: AgentRegisterPayload,
    socket: WebSocket,
    principal: Principal = OPERATOR,
  ): Promise<RegistrationResult> {
    const claimantId = ownerIdOf(principal);
    if (claimantId) {
      const currentOwner = await this.repository.getAgentOwner(payload.agentId);
      if (currentOwner && currentOwner !== claimantId) {
        this.logger.warn("Refused agent registration: the agent belongs to another account", {
          agentId: payload.agentId,
        });
        return { ok: false, message: `Agent ${payload.agentId} belongs to another account.` };
      }
    }

    const now = new Date().toISOString();
    const stored = await this.repository.upsertAgentConnection({
      id: payload.agentId,
      ...(claimantId ? { userId: claimantId } : {}),
      name: payload.name,
      platform: payload.platform,
      supportedCommands:
        payload.supportedCommands ?? [
          AgentCommand.Shutdown,
          AgentCommand.Restart,
          AgentCommand.Sleep,
          AgentCommand.Lock,
        ],
      connectedAt: now,
      lastSeenAt: now,
      ...(payload.macAddress ? { macAddress: payload.macAddress } : {}),
    });

    this.registry.registerAgent({
      id: payload.agentId,
      name: payload.name,
      platform: payload.platform,
      socket,
      ownerId: stored.ownerId,
      resumesCommands: payload.resumesCommands === true,
      ...(payload.supportedCommands ? { supportedCommands: payload.supportedCommands } : {}),
    });

    this.logger.info("Agent registered", {
      agentId: payload.agentId,
      platform: payload.platform,
      macAddress: payload.macAddress,
      owned: stored.ownerId !== null,
    });
    return { ok: true };
  }

  /** Whether the principal may see and command this agent. Unknown agents are refused. */
  async canAccessAgent(principal: Principal, agentId: string): Promise<boolean> {
    if (principal.kind === "operator") {
      return true;
    }
    return canAccess(principal, await this.agentOwner(agentId));
  }

  /** The account an agent belongs to; null when it has none or does not exist. */
  async agentOwner(agentId: string): Promise<string | null> {
    const connected = this.registry.getAgent(agentId);
    if (connected) {
      return connected.ownerId;
    }
    return (await this.repository.getAgentOwner(agentId)) ?? null;
  }

  /** Whether an agent has ever registered. */
  async agentExists(agentId: string): Promise<boolean> {
    return this.registry.getAgent(agentId) !== undefined || (await this.repository.getAgentOwner(agentId)) !== undefined;
  }

  /** Gives the PC to the account that redeemed its claim code. */
  async claimAgent(agentId: string, userId: string): Promise<void> {
    await this.repository.setAgentOwner(agentId, userId);
    this.registry.setAgentOwner(agentId, userId);
    this.logger.info("Agent claimed", { agentId });
    this.notifyChanged();
  }

  /** Called when ownership changes outside a socket, so connected apps get fresh lists. */
  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private notifyChanged(): void {
    for (const listener of this.changeListeners) {
      listener();
    }
  }

  async markHeartbeat(clientId: string, status: ConnectionStatus, sentAt: string): Promise<void> {
    this.registry.markHeartbeat(clientId, status, sentAt);
    await this.repository.markHeartbeat(clientId, status, sentAt);
  }

  async markDisconnected(disconnected: { id: string; kind: "device" | "agent" }, at: string): Promise<void> {
    if (disconnected.kind === "device") {
      await this.repository.markDeviceDisconnected(disconnected.id, at);
      // Also mark the companion agent as offline
      const companionAgentId = `${disconnected.id}-agent`;
      await this.repository.markAgentDisconnected(companionAgentId, at);
      return;
    }

    await this.repository.markAgentDisconnected(disconnected.id, at);
  }

  private async registerCompanionAgent(
    deviceId: string,
    deviceName: string,
    platform: string,
    now: string,
    ownerId: string | undefined,
  ): Promise<void> {
    const companionAgentId = `${deviceId}-agent`;
    const companionAgentName = `${deviceName}-agent`;

    await this.repository.upsertAgentConnection({
      id: companionAgentId,
      name: companionAgentName,
      platform,
      supportedCommands: [
        AgentCommand.Shutdown,
        AgentCommand.Restart,
        AgentCommand.Sleep,
        AgentCommand.Lock,
      ],
      connectedAt: now,
      lastSeenAt: now,
    });
    if (ownerId) {
      // The companion follows its phone to whichever account signed in.
      await this.repository.setAgentOwner(companionAgentId, ownerId);
    }

    this.logger.info("Companion agent registered", {
      companionAgentId,
      deviceId,
      platform,
    });
  }

  listDevices(principal: Principal = OPERATOR): DeviceSummary[] {
    return this.registry
      .listOwnedDevices()
      .filter((device) => canAccess(principal, device.ownerId))
      .map(({ ownerId: _ownerId, ...device }) => device);
  }

  async listAgents(principal: Principal = OPERATOR): Promise<AgentSummary[]> {
    const registryAgents = this.registry.listOwnedAgents();
    const onlineAgents = await this.repository.listOnlineAgents();

    // Merge: prefer registry agents (connected), then add database agents not in registry
    const agentIds = new Set(registryAgents.map((a) => a.id));
    const uniqueDatabaseAgents = onlineAgents.filter((a) => !agentIds.has(a.id));

    return [...registryAgents, ...uniqueDatabaseAgents]
      .filter((agent) => canAccess(principal, agent.ownerId))
      .map(({ ownerId: _ownerId, ...agent }) => agent);
  }
}
