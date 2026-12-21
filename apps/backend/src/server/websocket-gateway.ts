import type { IncomingMessage } from "node:http";
import type { Server } from "node:http";
import type WebSocket from "ws";
import { WebSocketServer } from "ws";
import {
  AgentCommand,
  ClientEventType,
  ServerEventType,
  type AckPayload,
  type ActivitySnapshotPayload,
  type AgentRegisterPayload,
  type AgentStatusPayload,
  type CommandReceivedPayload,
  type CommandResultPayload,
  type CommandResultSavedPayload,
  type CommandSendPayload,
  type CommandSnapshotPayload,
  type DeviceRegisterPayload,
  type DeviceStatePayload,
  type ErrorPayload,
  type HeartbeatPayload,
  type RaikoEnvelope,
} from "@raiko/shared-types";
import { Logger } from "../core/logger.js";
import type { ModuleContainer } from "./module-container.js";
import type { DatabaseClient } from "../database/database.js";
import { PC_NOT_FOUND, SERVER_FAILED } from "./errors.js";
import { bearerToken, resolvePrincipal, type Principal } from "../modules/auth/principal.js";

/** The account behind each open app socket, decided once when it connects. */
const socketUsers = new WeakMap<WebSocket, string>();

type UpgradeRequest = IncomingMessage & { raikoPrincipal?: Principal };

/** Two missed answers in a row and a connection counts as dead. */
const PING_MS = 15_000;

export function attachWebSocketGateway(
  server: Server,
  modules: ModuleContainer,
  logger: Logger,
  database: DatabaseClient,
  pingMs = PING_MS,
): void {
  const refreshApps = () => {
    broadcastSnapshots(modules).catch((error: unknown) => {
      logger.error("Failed to send snapshots after a change", serializeError(error));
    });
  };
  modules.devices.onChange((claimedAgentId) => {
    const claimed = claimedAgentId ? modules.registry.getAgent(claimedAgentId) : undefined;
    if (claimed) {
      sendAgentStatus(claimed.socket, true);
    }
    refreshApps();
  });
  modules.commands.onChange(refreshApps);

  const wss = new WebSocketServer({
    server,
    path: "/ws",
    // A signed-in user's token or a PC's own credential, only ever in the header:
    // addresses end up in logs.
    verifyClient: (info, done) => {
      void resolvePrincipal(bearerToken(info.req.headers.authorization), database)
        .then((principal) => {
          if (!principal) {
            logger.warn("Rejected websocket upgrade due to invalid token", {
              remoteAddress: info.req.socket.remoteAddress,
            });
            done(false, 401, "Unauthorized");
            return;
          }
          (info.req as UpgradeRequest).raikoPrincipal = principal;
          done(true);
        })
        .catch((error: unknown) => {
          logger.error("Failed to check websocket token", serializeError(error));
          done(false, 500, "Internal Server Error");
        });
    },
  });

  // A PC that loses power or its network never closes its connection. Without this
  // it would look online for minutes and commands would go nowhere.
  const silent = new WeakSet<WebSocket>();
  const pinger = setInterval(() => {
    for (const socket of wss.clients) {
      if (silent.has(socket)) {
        socket.terminate();
        continue;
      }
      silent.add(socket);
      socket.ping();
    }
  }, pingMs);
  pinger.unref();
  server.on("close", () => clearInterval(pinger));

  wss.on("connection", (socket, request) => {
    socket.on("pong", () => silent.delete(socket));
    const principal = (request as UpgradeRequest).raikoPrincipal;
    if (!principal) {
      socket.close(1008, "Unauthorized");
      return;
    }
    if (principal.kind === "user") {
      socketUsers.set(socket, principal.userId);
    }

    logger.info("Socket connected", {
      remoteAddress: request.socket.remoteAddress,
      principal: principal.kind,
    });

    socket.on("message", (raw) => {
      const handled =
        principal.kind === "user"
          ? handleAppMessage(modules, socket, principal.userId, raw.toString(), logger)
          : handleAgentMessage(modules, socket, principal.agentId, raw.toString(), logger);
      void handled.catch((error: unknown) => {
        logger.error("Failed to handle websocket message", serializeError(error));
        sendError(socket, SERVER_FAILED);
      });
    });

    socket.on("close", () => {
      void handleClose(modules, socket, logger).catch((error) => {
        logger.error("Failed to persist websocket disconnect", serializeError(error));
      });
    });
  });
}

/** What a phone or desktop app may do, always as the account it signed in to. */
async function handleAppMessage(
  modules: ModuleContainer,
  socket: WebSocket,
  userId: string,
  text: string,
  logger: Logger,
): Promise<void> {
  const envelope = parseEnvelope(text);

  switch (envelope?.type) {
    case ClientEventType.DeviceRegister: {
      const payload = envelope.payload as DeviceRegisterPayload;
      const registration = await modules.devices.registerDevice(payload, socket, userId);
      if (!registration.ok) {
        sendError(socket, registration.message);
        socket.close(1008, "Device ID is taken");
        return;
      }
      await modules.activity.track("device.register", payload.deviceId, payload.name);
      sendAck(socket, `Device ${payload.name} registered.`);
      await broadcastSnapshots(modules);
      return;
    }
    case ClientEventType.CommandSend: {
      const payload = envelope.payload as CommandSendPayload;
      if (!isAgentCommand(payload.action)) {
        sendError(socket, `Unsupported command: ${String(payload.action)}`);
        return;
      }
      if (!(await modules.devices.ownsAgent(userId, payload.targetAgentId))) {
        sendError(socket, PC_NOT_FOUND);
        return;
      }

      // Recorded as sent by this app, not by whichever device the message names.
      const sourceDeviceId = modules.registry.clientIdOf(socket) ?? userId;
      const result = await modules.commands.dispatch({ ...payload, sourceDeviceId });
      if (!result.ok) {
        sendError(socket, result.message);
      } else {
        sendAck(socket, result.message);
      }

      await broadcastSnapshots(modules);
      return;
    }
    case ClientEventType.Heartbeat:
      await handleHeartbeat(modules, socket, envelope.payload as HeartbeatPayload, logger);
      return;
    default:
      sendError(socket, `Unknown event type: ${String(envelope?.type)}`);
  }
}

/** What a PC may do, always as the one its credential belongs to. */
async function handleAgentMessage(
  modules: ModuleContainer,
  socket: WebSocket,
  agentId: string,
  text: string,
  logger: Logger,
): Promise<void> {
  const envelope = parseEnvelope(text);

  switch (envelope?.type) {
    case ClientEventType.AgentRegister: {
      const registration = await modules.devices.registerAgent(
        agentId,
        envelope.payload as AgentRegisterPayload,
        socket,
      );
      if (!registration.ok) {
        sendError(socket, registration.message);
        socket.close(4001, "removed");
        return;
      }
      await modules.activity.track("agent.register", agentId, registration.name);
      sendAck(socket, `Agent ${registration.name} registered.`);
      sendAgentStatus(socket, registration.owned);
      await modules.commands.resume(agentId);
      await broadcastSnapshots(modules);
      return;
    }
    case ClientEventType.CommandReceived: {
      const payload = envelope.payload as CommandReceivedPayload;
      await modules.commands.markReceived(payload.commandId, agentId);
      return;
    }
    case ClientEventType.CommandResult: {
      const payload: CommandResultPayload = { ...(envelope.payload as CommandResultPayload), agentId };
      const recorded = await modules.commands.recordResult(payload);
      // Said for an unknown command too: resending that one would never help.
      if (modules.registry.getAgent(agentId)?.resumesCommands) {
        const saved: CommandResultSavedPayload = { commandId: payload.commandId };
        send(socket, ServerEventType.CommandResultSaved, saved);
      }
      if (!recorded) {
        logger.warn("Rejected unknown command result", {
          commandId: payload.commandId,
          agentId,
          action: payload.action,
          status: payload.status,
        });
        return;
      }

      await broadcastCommandResult(modules, payload);
      await broadcastSnapshots(modules);
      return;
    }
    case ClientEventType.Heartbeat:
      await handleHeartbeat(modules, socket, envelope.payload as HeartbeatPayload, logger);
      return;
    default:
      sendError(socket, `Unknown event type: ${String(envelope?.type)}`);
  }
}

async function handleHeartbeat(
  modules: ModuleContainer,
  socket: WebSocket,
  payload: HeartbeatPayload,
  logger: Logger,
): Promise<void> {
  // A socket keeps only itself alive, never another client.
  if (payload.clientId !== modules.registry.clientIdOf(socket)) {
    logger.warn("Ignored heartbeat for a client this socket did not register", {
      clientId: payload.clientId,
    });
    return;
  }
  await modules.devices.markHeartbeat(payload.clientId, payload.status, payload.sentAt);
  await modules.activity.track("heartbeat", payload.clientId, payload.status);
  await broadcastSnapshots(modules);
}

/** undefined for anything that is not a JSON message with a payload. */
function parseEnvelope(text: string): RaikoEnvelope<unknown> | undefined {
  try {
    const envelope = JSON.parse(text) as RaikoEnvelope<unknown> | null;
    return typeof envelope?.payload === "object" && envelope.payload !== null ? envelope : undefined;
  } catch {
    return undefined;
  }
}

async function handleClose(modules: ModuleContainer, socket: WebSocket, logger: Logger): Promise<void> {
  const disconnected = modules.registry.unregisterSocket(socket);
  if (disconnected) {
    const disconnectedAt = new Date().toISOString();
    await modules.devices.markDisconnected(disconnected, disconnectedAt);
    await modules.activity.track(`${disconnected.kind}.disconnect`, disconnected.id, disconnected.name);
  } else {
    await modules.activity.track("socket.close", "unknown", "Socket disconnected");
  }

  await broadcastSnapshots(modules);
  logger.info("Socket disconnected");
}

/** Each device gets the devices, agents, activity and commands its account can see. */
async function broadcastSnapshots(modules: ModuleContainer): Promise<void> {
  const groups = new Map<string, WebSocket[]>();
  for (const socket of modules.registry.listDeviceSockets()) {
    const userId = socketUsers.get(socket);
    if (!userId) {
      continue;
    }
    const sockets = groups.get(userId);
    if (sockets) {
      sockets.push(socket);
    } else {
      groups.set(userId, [socket]);
    }
  }

  await Promise.all(
    [...groups.entries()].map(async ([userId, sockets]) => {
      const [agents, activityEntries, commandEntries] = await Promise.all([
        modules.devices.listAgents(userId),
        modules.activity.list(userId),
        modules.commands.list(userId),
      ]);

      const deviceState: DeviceStatePayload = {
        devices: modules.devices.listDevices(userId),
        agents,
      };
      const activity: ActivitySnapshotPayload = {
        activity: activityEntries,
      };
      const commands: CommandSnapshotPayload = {
        commands: commandEntries,
      };

      broadcast(sockets, ServerEventType.DeviceState, deviceState);
      broadcast(sockets, ServerEventType.ActivitySnapshot, activity);
      broadcast(sockets, ServerEventType.CommandSnapshot, commands);
    }),
  );
}

async function broadcastCommandResult(
  modules: ModuleContainer,
  payload: CommandResultPayload,
): Promise<void> {
  const ownerId = await modules.devices.agentOwner(payload.agentId);
  if (!ownerId) {
    return;
  }
  const sockets = modules.registry.listDeviceSockets().filter((socket) => socketUsers.get(socket) === ownerId);
  broadcast(sockets, ServerEventType.CommandResult, payload);
}

function broadcast<TPayload>(
  sockets: WebSocket[],
  type: ServerEventType,
  payload: TPayload,
): void {
  const serialized = JSON.stringify({
    type,
    payload,
  } satisfies RaikoEnvelope<TPayload>);

  for (const socket of sockets) {
    if (socket.readyState === socket.OPEN) {
      socket.send(serialized);
    }
  }
}

function send<TPayload>(socket: WebSocket, type: ServerEventType, payload: TPayload): void {
  const event: RaikoEnvelope<TPayload> = { type, payload };
  socket.send(JSON.stringify(event));
}

function sendAgentStatus(socket: WebSocket, owned: boolean): void {
  const payload: AgentStatusPayload = { owned };
  send(socket, ServerEventType.AgentStatus, payload);
}

function sendAck(socket: WebSocket, message: string): void {
  const payload: AckPayload = { message };
  send(socket, ServerEventType.Ack, payload);
}

function sendError(socket: WebSocket, message: string): void {
  const payload: ErrorPayload = { message };
  send(socket, ServerEventType.Error, payload);
}


function isAgentCommand(value: unknown): value is AgentCommand {
  return Object.values(AgentCommand).includes(value as AgentCommand);
}

function serializeError(error: unknown): Record<string, unknown> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };
  }

  return {
    error,
  };
}
