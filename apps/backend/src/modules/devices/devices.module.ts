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
import { hashAgentCredential, isAgentId, newAgentCredential, newAgentId } from "./agent-credential.js";

/** A PC nobody added to an account is forgotten after this long offline. It enrolls again if it returns. */
const UNCLAIMED_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type RegistrationResult = { ok: true } | { ok: false; message: string };

export class DevicesModule {
  private readonly changeListeners = new Set<(claimedAgentId?: string) => void>();

  constructor(
    private readonly repository: DevicesRepository,
    private readonly registry: DeviceRegistry,
    private readonly logger: Logger,
  ) {}

  async reconcileStartupState(): Promise<void> {
    const reconciliation = await this.repository.reconcileStartupState(new Date().toISOString());

    this.logger.info("Reconciled persisted connection state on startup", reconciliation);
  }

  /** A new PC gets its ID and its secret here. The secret is returned once and only its hash is kept. */
  async enrollAgent(input: { name: string; platform: string }): Promise<{ agentId: string; credential: string }> {
    const now = new Date();
    await this.repository.deleteUnclaimedAgents(new Date(now.getTime() - UNCLAIMED_TTL_MS).toISOString());

    const agentId = newAgentId();
    const credential = newAgentCredential();
    await this.repository.createAgent({
      id: agentId,
      name: input.name,
      platform: input.platform,
      credentialHash: hashAgentCredential(credential),
      enrolledAt: now.toISOString(),
    });
    this.logger.info("Agent enrolled", { agentId, platform: input.platform });
    return { agentId, credential };
  }

  async registerDevice(payload: DeviceRegisterPayload, socket: WebSocket, userId: string): Promise<RegistrationResult> {
    const connected = this.registry.getDevice(payload.deviceId);
    if (isAgentId(payload.deviceId) || (connected && connected.ownerId !== userId)) {
      this.logger.warn("Refused device registration: the ID is taken", { deviceId: payload.deviceId });
      return { ok: false, message: "This device is in use by another account. Sign out there first." };
    }

    this.registry.registerDevice({
      id: payload.deviceId,
      name: payload.name,
      platform: payload.platform,
      kind: payload.kind,
      socket,
      ownerId: userId,
    });

    const now = new Date().toISOString();
    await this.repository.upsertDeviceConnection({
      id: payload.deviceId,
      // A phone belongs to whoever signed in on it last.
      userId,
      name: payload.name,
      platform: payload.platform,
      kind: payload.kind,
      connectedAt: now,
      lastSeenAt: now,
    });

    this.logger.info("Device registered", {
      deviceId: payload.deviceId,
      platform: payload.platform,
      kind: payload.kind,
    });
    return { ok: true };
  }

  /** The PC is the one its credential names, whatever ID it sends. */
  async registerAgent(
    agentId: string,
    payload: AgentRegisterPayload,
    socket: WebSocket,
  ): Promise<{ ok: true; owned: boolean; name: string } | { ok: false; message: string }> {
    const supportedCommands = payload.supportedCommands ?? [
      AgentCommand.Shutdown,
      AgentCommand.Restart,
      AgentCommand.Sleep,
      AgentCommand.Lock,
    ];
    const now = new Date().toISOString();
    const stored = await this.repository.markAgentConnected({
      id: agentId,
      platform: payload.platform,
      supportedCommands,
      connectedAt: now,
      lastSeenAt: now,
      ...(payload.macAddress ? { macAddress: payload.macAddress } : {}),
    });
    if (!stored) {
      return { ok: false, message: "This PC was removed." };
    }

    this.registry.registerAgent({
      id: agentId,
      name: stored.name,
      platform: payload.platform,
      socket,
      ownerId: stored.ownerId,
      resumesCommands: payload.resumesCommands === true,
      supportedCommands,
    });

    this.logger.info("Agent registered", { agentId, platform: payload.platform, owned: stored.ownerId !== null });
    return { ok: true, owned: stored.ownerId !== null, name: stored.name };
  }

  /** Whether the PC is on this account. Someone else's PC and an unknown one look the same. */
  async ownsAgent(userId: string, agentId: string): Promise<boolean> {
    return (await this.agentOwner(agentId)) === userId;
  }

  /** The account an agent belongs to; null when it has none or does not exist. */
  async agentOwner(agentId: string): Promise<string | null> {
    const connected = this.registry.getAgent(agentId);
    if (connected) {
      return connected.ownerId;
    }
    return (await this.repository.getAgentOwner(agentId)) ?? null;
  }

  /** Gives the PC to the account that redeemed its claim code. */
  async claimAgent(agentId: string, userId: string): Promise<void> {
    await this.repository.setAgentOwner(agentId, userId);
    this.registry.setAgentOwner(agentId, userId);
    this.logger.info("Agent claimed", { agentId });
    this.notifyChanged(agentId);
  }

  async renameAgent(agentId: string, userId: string, name: string): Promise<boolean> {
    if (!(await this.repository.renameAgent(agentId, userId, name))) {
      return false;
    }
    this.registry.renameAgent(agentId, name);
    this.notifyChanged();
    return true;
  }

  /** Takes a PC or phone off the account. A PC's credential ends with it and its connection is closed. */
  async remove(id: string, userId: string): Promise<boolean> {
    const agentDeleted = await this.repository.deleteAgent(id, userId);
    if (agentDeleted) {
      this.registry.dropAgent(id);
    }
    const deviceDeleted = await this.repository.deleteDevice(id, userId);
    if (agentDeleted || deviceDeleted) {
      this.notifyChanged();
    }
    return agentDeleted || deviceDeleted;
  }

  /** Called when PCs change outside a socket, so connected apps get fresh lists. */
  onChange(listener: (claimedAgentId?: string) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  private notifyChanged(claimedAgentId?: string): void {
    for (const listener of this.changeListeners) {
      listener(claimedAgentId);
    }
  }

  async markHeartbeat(clientId: string, status: ConnectionStatus, sentAt: string): Promise<void> {
    this.registry.markHeartbeat(clientId, status, sentAt);
    await this.repository.markHeartbeat(clientId, status, sentAt);
  }

  async markDisconnected(disconnected: { id: string; kind: "device" | "agent" }, at: string): Promise<void> {
    if (disconnected.kind === "device") {
      await this.repository.markDeviceDisconnected(disconnected.id, at);
      return;
    }

    await this.repository.markAgentDisconnected(disconnected.id, at);
  }

  listDevices(userId: string): DeviceSummary[] {
    return this.registry
      .listOwnedDevices()
      .filter((device) => device.ownerId === userId)
      .map(({ ownerId: _ownerId, ...device }) => device);
  }

  /** Every PC on the account. One without a live connection is offline, whatever its row says. */
  async listAgents(userId: string): Promise<AgentSummary[]> {
    const connected = new Map(this.registry.listAgents().map((agent) => [agent.id, agent]));
    const stored = await this.repository.listAgentsOf(userId);
    return stored.map((agent) => {
      const live = connected.get(agent.id);
      return live ? { ...agent, ...live, name: agent.name } : { ...agent, status: "offline" };
    });
  }
}
