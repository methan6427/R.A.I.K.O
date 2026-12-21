import type WebSocket from "ws";
import {
  ServerEventType,
  AgentCommand,
  type CommandDispatchPayload,
  type RaikoEnvelope,
} from "@raiko/shared-types";
import { Logger } from "../../core/logger.js";
import { DeviceRegistry } from "../devices/device-registry.js";
import type { DevicesRepository } from "../devices/devices.repository.js";

export interface DispatchResult {
  ok: boolean;
  message: string;
  /** Nothing was sent because the agent has no open connection. */
  offline?: boolean;
  /** The server did it itself, so no agent will report a result. */
  completed?: boolean;
}

/** How long after its last sign of life an agent counts as reconnecting, not offline. */
export const RECONNECT_GRACE_MS = 2 * 60_000;

export class CommandDispatcher {
  constructor(
    private readonly registry: DeviceRegistry,
    private readonly logger: Logger,
    private readonly devicesRepository?: DevicesRepository,
  ) {}

  /** The agent's name if it dropped off so recently that it is probably coming back. */
  async reconnectingAgentName(agentId: string): Promise<string | undefined> {
    const agent = await this.devicesRepository?.findAgent(agentId);
    if (!agent || Date.now() - agent.lastSeenAt.getTime() > RECONNECT_GRACE_MS) {
      return undefined;
    }
    return agent.name;
  }

  /** Whether a command sent now would go out on an open connection. */
  isReachable(agentId: string): boolean {
    const socket =
      this.registry.getAgent(agentId)?.socket ??
      (agentId.endsWith("-agent") ? this.registry.getDevice(agentId.slice(0, -"-agent".length))?.socket : undefined);
    return socket !== undefined && socket.readyState === socket.OPEN;
  }

  /** Whether an unconfirmed command may be sent to this agent again. */
  resumesCommands(agentId: string): boolean {
    return this.registry.getAgent(agentId)?.resumesCommands ?? false;
  }

  async dispatch(payload: CommandDispatchPayload): Promise<DispatchResult> {
    const agent = this.registry.getAgent(payload.targetAgentId);

    // Handle wake_up command for offline agents
    if (payload.action === AgentCommand.WakeUp && !agent) {
      return this.handleOfflineWakeUp(payload);
    }

    if (!agent) {
      // Companion agents ({deviceId}-agent) have no socket — route to the parent device
      if (payload.targetAgentId.endsWith("-agent")) {
        const parentDeviceId = payload.targetAgentId.slice(0, -"-agent".length);
        const device = this.registry.getDevice(parentDeviceId);
        if (device) {
          return this.dispatchToSocket(device.socket, payload);
        }
      }
      return this.notConnected(payload.targetAgentId);
    }

    return this.dispatchToSocket(agent.socket, payload);
  }

  private dispatchToSocket(socket: WebSocket, payload: CommandDispatchPayload): DispatchResult {
    if (socket.readyState !== socket.OPEN) {
      return this.notConnected(payload.targetAgentId);
    }

    const event: RaikoEnvelope<CommandDispatchPayload> = {
      type: ServerEventType.CommandDispatch,
      payload,
    };

    try {
      socket.send(JSON.stringify(event));
      this.logger.info("Command dispatched", {
        commandId: payload.commandId,
        targetAgentId: payload.targetAgentId,
        action: payload.action,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown socket dispatch error";
      this.logger.warn("Command dispatch failed", {
        commandId: payload.commandId,
        targetAgentId: payload.targetAgentId,
        action: payload.action,
        reason: message,
      });

      return {
        ok: false,
        message: `Failed to dispatch command to ${payload.targetAgentId}: ${message}`,
      };
    }

    return { ok: true, message: "Command dispatched." };
  }

  private notConnected(agentId: string): DispatchResult {
    return { ok: false, offline: true, message: `Agent ${agentId} is not connected.` };
  }

  private async handleOfflineWakeUp(payload: CommandDispatchPayload): Promise<DispatchResult> {
    if (!this.devicesRepository) {
      return {
        ok: false,
        message: "Wake-on-LAN is not available. Agent is offline.",
      };
    }

    try {
      const targetAgent = await this.devicesRepository.findAgent(payload.targetAgentId);

      if (!targetAgent?.macAddress) {
        return {
          ok: false,
          message: `Cannot wake agent ${payload.targetAgentId}: MAC address not available.`,
        };
      }

      await this.sendWakeOnLanPacket(targetAgent.macAddress);

      this.logger.info("Wake-on-LAN packet sent", {
        commandId: payload.commandId,
        targetAgentId: payload.targetAgentId,
        macAddress: targetAgent.macAddress,
      });

      return { ok: true, completed: true, message: "Wake-on-LAN packet sent." };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      this.logger.error("Failed to send Wake-on-LAN packet", {
        commandId: payload.commandId,
        targetAgentId: payload.targetAgentId,
        error: message,
      });

      return {
        ok: false,
        message: `Failed to send Wake-on-LAN packet: ${message}`,
      };
    }
  }

  private async sendWakeOnLanPacket(macAddress: string): Promise<void> {
    const { sendWakeOnLan } = await import("../../network/wol-sender.js");
    await sendWakeOnLan(macAddress);
  }
}
