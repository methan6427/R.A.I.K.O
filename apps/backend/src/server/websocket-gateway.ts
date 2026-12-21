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
import { canAccess, principalKey, resolvePrincipal, type Principal } from "../modules/auth/principal.js";

/** Who each open socket acts for, decided once when it connects. */
const socketPrincipals = new WeakMap<WebSocket, Principal>();

type UpgradeRequest = IncomingMessage & { raikoPrincipal?: Principal };

/** Two missed answers in a row and a connection counts as dead. */
const PING_MS = 15_000;

export function attachWebSocketGateway(
  server: Server,
  modules: ModuleContainer,
  logger: Logger,
  database?: DatabaseClient,
  pingMs = PING_MS,
): void {
  const refreshApps = () => {
    broadcastSnapshots(modules).catch((error: unknown) => {
      logger.error("Failed to send snapshots after a change", serializeError(error));
    });
  };
  modules.devices.onChange(refreshApps);
  modules.commands.onChange(refreshApps);

  const wss = new WebSocketServer({
    server,
    path: "/ws",
    // The token is a signed-in user's JWT, an agent's API key, or the shared operator token.
    verifyClient: (info, done) => {
      const url = new URL(info.req.url ?? "/ws", "ws://localhost");
      const header = info.req.headers["x-raiko-token"];
      const token = url.searchParams.get("token") ?? (typeof header === "string" ? header : undefined);

      void resolvePrincipal(token, { auth: modules.auth, database })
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
    socketPrincipals.set(socket, principal);

    logger.info("Socket connected", {
      remoteAddress: request.socket.remoteAddress,
      principal: principal.kind,
    });

    socket.on("message", (raw) => {
      void handleMessage(modules, socket, principal, raw.toString(), logger).catch((error) => {
        logger.error("Failed to handle websocket message", serializeError(error));
        sendError(socket, error instanceof Error ? error.message : "Invalid payload");
      });
    });

    socket.on("close", () => {
      void handleClose(modules, socket, logger).catch((error) => {
        logger.error("Failed to persist websocket disconnect", serializeError(error));
      });
    });
  });
}

async function handleMessage(
  modules: ModuleContainer,
  socket: WebSocket,
  principal: Principal,
  text: string,
  logger: Logger,
): Promise<void> {
  const envelope = JSON.parse(text) as RaikoEnvelope<unknown>;

  switch (envelope.type) {
    case ClientEventType.DeviceRegister: {
      const payload = envelope.payload as DeviceRegisterPayload;
      await modules.devices.registerDevice(payload, socket, principal);
      await modules.activity.track("device.register", payload.deviceId, payload.name);
      sendAck(socket, `Device ${payload.name} registered.`);
      await broadcastSnapshots(modules);
      return;
    }
    case ClientEventType.AgentRegister: {
      const payload = envelope.payload as AgentRegisterPayload;
      const registration = await modules.devices.registerAgent(payload, socket, principal);
      if (!registration.ok) {
        sendError(socket, registration.message);
        socket.close(1008, "Agent belongs to another account");
        return;
      }
      await modules.activity.track("agent.register", payload.agentId, payload.name);
      sendAck(socket, `Agent ${payload.name} registered.`);
      await modules.commands.resume(payload.agentId);
      await broadcastSnapshots(modules);
      return;
    }
    case ClientEventType.CommandSend: {
      const payload = envelope.payload as CommandSendPayload;
      if (!isAgentCommand(payload.action)) {
        sendError(socket, `Unsupported command: ${String(payload.action)}`);
        return;
      }
      // Someone else's agent looks the same as one that does not exist.
      if (!(await modules.devices.canAccessAgent(principal, payload.targetAgentId))) {
        sendError(socket, `Agent ${payload.targetAgentId} not found.`);
        return;
      }

      const result = await modules.commands.dispatch(payload);
      if (!result.ok) {
        sendError(socket, result.message);
      } else {
        sendAck(socket, result.message);
      }

      await broadcastSnapshots(modules);
      return;
    }
    case ClientEventType.CommandReceived: {
      const payload = envelope.payload as CommandReceivedPayload;
      if (payload.agentId === modules.registry.clientIdOf(socket)) {
        await modules.commands.markReceived(payload.commandId, payload.agentId);
      }
      return;
    }
    case ClientEventType.CommandResult: {
      const payload = envelope.payload as CommandResultPayload;
      const recorded = await modules.commands.recordResult(payload);
      // Said for an unknown command too: resending that one would never help.
      if (modules.registry.getAgent(payload.agentId)?.resumesCommands) {
        const saved: CommandResultSavedPayload = { commandId: payload.commandId };
        send(socket, ServerEventType.CommandResultSaved, saved);
      }
      if (!recorded) {
        logger.warn("Rejected unknown command result", {
          commandId: payload.commandId,
          agentId: payload.agentId,
          action: payload.action,
          status: payload.status,
        });
        return;
      }

      await broadcastCommandResult(modules, payload, socket);
      await broadcastSnapshots(modules);
      return;
    }
    case ClientEventType.Heartbeat: {
      const payload = envelope.payload as HeartbeatPayload;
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
      return;
    }
    default:
      sendError(socket, `Unknown event type: ${String(envelope.type)}`);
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
  const groups = new Map<string, { principal: Principal; sockets: WebSocket[] }>();
  for (const socket of modules.registry.listDeviceSockets()) {
    const principal = socketPrincipals.get(socket);
    if (!principal) {
      continue;
    }
    const key = principalKey(principal);
    const group = groups.get(key);
    if (group) {
      group.sockets.push(socket);
    } else {
      groups.set(key, { principal, sockets: [socket] });
    }
  }

  await Promise.all(
    [...groups.values()].map(async ({ principal, sockets }) => {
      const [agents, activityEntries, commandEntries] = await Promise.all([
        modules.devices.listAgents(principal),
        modules.activity.list(principal),
        modules.commands.list(principal),
      ]);

      const deviceState: DeviceStatePayload = {
        devices: modules.devices.listDevices(principal),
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
  except?: WebSocket,
): Promise<void> {
  const ownerId = await modules.devices.agentOwner(payload.agentId);
  const sockets = modules.registry.listDeviceSockets().filter((socket) => {
    const principal = socketPrincipals.get(socket);
    return principal !== undefined && canAccess(principal, ownerId);
  });
  broadcast(sockets, ServerEventType.CommandResult, payload, except);
}

function broadcast<TPayload>(
  sockets: WebSocket[],
  type: ServerEventType,
  payload: TPayload,
  except?: WebSocket,
): void {
  const serialized = JSON.stringify({
    type,
    payload,
  } satisfies RaikoEnvelope<TPayload>);

  for (const socket of sockets) {
    if (socket !== except && socket.readyState === socket.OPEN) {
      socket.send(serialized);
    }
  }
}

function send<TPayload>(socket: WebSocket, type: ServerEventType, payload: TPayload): void {
  const event: RaikoEnvelope<TPayload> = { type, payload };
  socket.send(JSON.stringify(event));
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
