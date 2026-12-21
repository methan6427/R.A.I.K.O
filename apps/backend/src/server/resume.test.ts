import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import WebSocket from "ws";
import {
  AgentCommand,
  ClientEventType,
  ServerEventType,
  type AckPayload,
  type CommandDispatchPayload,
  type ErrorPayload,
  type RaikoEnvelope,
} from "@raiko/shared-types";
import type { BackendConfig } from "../config/env.js";
import { Logger } from "../core/logger.js";
import { createInMemoryDatabase } from "../database/test-database.js";
import { createApp } from "./create-app.js";
import { attachWebSocketGateway } from "./websocket-gateway.js";

process.env.JWT_SECRET = "test-secret-for-sp05-c05";

const TOKEN = "integration-secret";

const config: BackendConfig = {
  environment: "test",
  host: "127.0.0.1",
  port: 0,
  authToken: TOKEN,
  activityLimit: 50,
  commandLimit: 50,
  logLevel: "error",
  runMigrations: true,
  database: { url: "postgres://raiko:test@localhost:5432/raiko_test", sslMode: "disable" },
  bootstrapUser: { id: "operator-admin", email: "admin@raiko.local", displayName: "R.A.I.K.O Operator" },
  tts: { piperPath: "/usr/bin/piper", voicesDir: "/tmp/piper-voices" },
};

const AGENT = "pc-1";

/** A socket that keeps everything it receives, so a test can also check what did not arrive. */
class Client {
  readonly received: RaikoEnvelope<unknown>[] = [];

  constructor(readonly socket: WebSocket) {
    socket.on("message", (raw) => this.received.push(JSON.parse(raw.toString()) as RaikoEnvelope<unknown>));
  }

  send(type: ClientEventType, payload: unknown): void {
    this.socket.send(JSON.stringify({ type, payload }));
  }

  ofType<T>(type: ServerEventType): T[] {
    return this.received.filter((envelope) => envelope.type === type).map((envelope) => envelope.payload as T);
  }

  dispatched(): string[] {
    return this.ofType<CommandDispatchPayload>(ServerEventType.CommandDispatch).map((command) => command.commandId);
  }
}

async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function start(t: TestContext, pingMs?: number) {
  const logger = new Logger("test", { minLevel: "error", sink: () => {} });
  const database = createInMemoryDatabase(logger);
  const bundle = await createApp(config, {
    logger,
    database,
    mailer: { async sendVerificationEmail() {}, async sendAPIKeyEmail() {} },
  });
  attachWebSocketGateway(bundle.app.server, bundle.modules, logger, database, pingMs);
  await bundle.app.listen({ host: "127.0.0.1", port: 0 });
  const port = (bundle.app.server.address() as AddressInfo).port;
  const clients: Client[] = [];
  t.after(async () => {
    for (const client of clients) client.socket.terminate();
    await bundle.app.close();
    await database.close();
  });

  async function connect(options: WebSocket.ClientOptions = {}): Promise<Client> {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { "x-raiko-token": TOKEN }, ...options });
    const client = new Client(socket);
    clients.push(client);
    await new Promise((resolve, reject) => socket.once("open", resolve).once("error", reject));
    return client;
  }

  async function connectAgent(resumesCommands = true): Promise<Client> {
    const agent = await connect();
    agent.send(ClientEventType.AgentRegister, { agentId: AGENT, name: "Desk PC", platform: "linux", resumesCommands });
    await until(() => agent.ofType(ServerEventType.Ack).length > 0, "the agent is registered");
    return agent;
  }

  const phone = await connect();
  phone.send(ClientEventType.DeviceRegister, { deviceId: "phone", name: "Phone", platform: "android", kind: "mobile" });
  await until(() => phone.ofType(ServerEventType.Ack).length > 0, "the phone is registered");

  return {
    database,
    modules: bundle.modules,
    phone,
    connect,
    connectAgent,
    async drop(agent: Client) {
      agent.socket.terminate();
      await until(() => !bundle.modules.registry.getAgent(AGENT), "the server saw the agent leave");
    },
    /** Sends a command and gives back the server's answer to the phone. */
    async command(commandId: string, action = AgentCommand.Lock): Promise<{ ok: boolean; message: string }> {
      const acks = phone.ofType(ServerEventType.Ack).length;
      const errors = phone.ofType(ServerEventType.Error).length;
      phone.send(ClientEventType.CommandSend, { commandId, sourceDeviceId: "phone", targetAgentId: AGENT, action });
      await until(
        () =>
          phone.ofType(ServerEventType.Ack).length > acks || phone.ofType(ServerEventType.Error).length > errors,
        "the phone got an answer",
      );
      const error = phone.ofType<ErrorPayload>(ServerEventType.Error)[errors];
      const ack = phone.ofType<AckPayload>(ServerEventType.Ack)[acks];
      return error ? { ok: false, message: error.message } : { ok: true, message: ack!.message };
    },
    async status(commandId: string): Promise<string | undefined> {
      const result = await database.query<{ status: string }>(`SELECT status FROM commands WHERE command_id = $1`, [
        commandId,
      ]);
      return result.rows[0]?.status;
    },
    async confirmed(commandId: string): Promise<boolean> {
      const result = await database.query(
        `SELECT 1 FROM commands WHERE command_id = $1 AND delivered_at IS NOT NULL`,
        [commandId],
      );
      return result.rows.length > 0;
    },
  };
}

test("[SP05-C05] a command sent while the agent reconnects reaches it when it is back, until it confirms", async (t) => {
  const server = await start(t);
  await server.drop(await server.connectAgent());

  const answer = await server.command("cmd-1");
  assert.deepEqual(answer, { ok: true, message: "Desk PC is reconnecting. This runs as soon as it is back." });

  // It arrives, but the connection drops before the agent can confirm: it must come again.
  const second = await server.connectAgent();
  await until(() => second.dispatched().length === 1, "the waiting command arrived");
  await server.drop(second);
  const third = await server.connectAgent();
  await until(() => third.dispatched().length === 1, "the unconfirmed command arrived again");

  third.send(ClientEventType.CommandReceived, { commandId: "cmd-1", agentId: AGENT });
  await until(() => server.confirmed("cmd-1"), "the command is confirmed");
  await server.drop(third);

  // Its result is sent after yet another reconnect. The command itself is not sent again.
  const fourth = await server.connectAgent();
  fourth.send(ClientEventType.CommandResult, {
    commandId: "cmd-1",
    agentId: AGENT,
    action: AgentCommand.Lock,
    status: "success",
    output: "Locked.",
    completedAt: new Date().toISOString(),
  });
  await until(
    () => fourth.ofType(ServerEventType.CommandResultSaved).length === 1,
    "the server said the result is saved",
  );
  assert.deepEqual(fourth.dispatched(), []);
  assert.equal(await server.status("cmd-1"), "success");
});

test("[SP05-C05] an agent that cannot confirm commands is never sent the same one twice", async (t) => {
  const server = await start(t);
  const first = await server.connectAgent(false);
  assert.equal((await server.command("cmd-restart", AgentCommand.Restart)).ok, true);
  await until(() => first.dispatched().length === 1, "the restart arrived");
  await server.drop(first);

  const second = await server.connectAgent(false);
  assert.equal((await server.command("cmd-lock")).ok, true);
  await until(() => second.dispatched().length > 0, "the lock arrived");
  assert.deepEqual(second.dispatched(), ["cmd-lock"]);
});

test("[SP05-C05] a PC that has been off for a while is reported at once, and nothing waits for it", async (t) => {
  const server = await start(t);
  await server.drop(await server.connectAgent());
  const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
  await until(async () => {
    const row = await server.database.query(`SELECT 1 FROM agents WHERE id = $1 AND status = 'offline'`, [AGENT]);
    return row.rows.length > 0;
  }, "the agent is stored as offline");
  await server.database.query(`UPDATE agents SET last_seen_at = $2, disconnected_at = $2 WHERE id = $1`, [
    AGENT,
    hourAgo,
  ]);

  assert.equal((await server.command("cmd-late", AgentCommand.Shutdown)).ok, false);
  assert.equal(await server.status("cmd-late"), "failed");
  const agent = await server.connectAgent();
  assert.equal((await server.command("cmd-now")).ok, true);
  await until(() => agent.dispatched().length > 0, "the new command arrived");
  assert.deepEqual(agent.dispatched(), ["cmd-now"]);
});

test("[SP05-C05] a command that waited too long is dropped, not run late", async (t) => {
  const server = await start(t);
  await server.drop(await server.connectAgent());
  assert.equal((await server.command("cmd-old", AgentCommand.Shutdown)).ok, true);
  await server.database.query(`UPDATE commands SET created_at = $2 WHERE command_id = $1`, [
    "cmd-old",
    new Date(Date.now() - 3 * 60_000).toISOString(),
  ]);

  const agent = await server.connectAgent();
  assert.equal((await server.command("cmd-new")).ok, true);
  await until(() => agent.dispatched().length > 0, "the new command arrived");
  assert.deepEqual(agent.dispatched(), ["cmd-new"]);

  await server.modules.commands.expireStale();
  assert.equal(await server.status("cmd-old"), "failed");
  const entry = (await server.modules.commands.list()).find((command) => command.commandId === "cmd-old");
  assert.equal(entry?.output, "The PC did not come back in time, so this was not run.");
});

test("[SP05-C05] a command id cannot be used again to replace an earlier command", async (t) => {
  const server = await start(t);
  const agent = await server.connectAgent();
  assert.equal((await server.command("cmd-same", AgentCommand.Lock)).ok, true);
  const again = await server.command("cmd-same", AgentCommand.Shutdown);
  assert.deepEqual(again, { ok: false, message: "That command was already sent. Try again." });
  assert.deepEqual(agent.dispatched(), ["cmd-same"]);
});

test("[SP05-C05] a connection that stops answering is closed, a live one stays", async (t) => {
  const server = await start(t, 50);
  const dead = await server.connect({ autoPong: false } as WebSocket.ClientOptions);
  await until(() => dead.socket.readyState === WebSocket.CLOSED, "the silent connection is closed");
  assert.equal(server.phone.socket.readyState, WebSocket.OPEN);
});
