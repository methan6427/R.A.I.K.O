import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import WebSocket from "ws";
import {
  AgentCommand,
  ClientEventType,
  ServerEventType,
  type AckPayload,
  type CommandDispatchPayload,
  type ErrorPayload,
} from "@raiko/shared-types";
import { startTestServer, TestClient, until } from "./test-server.js";

const AGENT = "pc-1";

function dispatched(agent: TestClient): string[] {
  return agent.ofType<CommandDispatchPayload>(ServerEventType.CommandDispatch).map((command) => command.commandId);
}

async function start(t: TestContext, pingMs?: number) {
  const server = await startTestServer(pingMs === undefined ? {} : { pingMs });
  t.after(() => server.close());
  const { database, modules } = server;
  const user = await server.account("adam");
  const credential = await server.addAgent(AGENT, user.id, "Desk PC");
  const phone = await server.connectPhone(user.jwt, "phone");
  const connectAgent = (resumesCommands = true) =>
    server.connectAgent(credential, { platform: "linux", resumesCommands });

  return {
    database,
    modules,
    phone,
    connect: (options: WebSocket.ClientOptions) => server.connect(user.jwt, options),
    connectAgent,
    async drop(agent: TestClient) {
      agent.socket.terminate();
      await until(() => !modules.registry.getAgent(AGENT), "the server saw the agent leave");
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
  await until(() => dispatched(second).length === 1, "the waiting command arrived");
  await server.drop(second);
  const third = await server.connectAgent();
  await until(() => dispatched(third).length === 1, "the unconfirmed command arrived again");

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
  assert.deepEqual(dispatched(fourth), []);
  assert.equal(await server.status("cmd-1"), "success");
});

test("[SP05-C05] an agent that cannot confirm commands is never sent the same one twice", async (t) => {
  const server = await start(t);
  const first = await server.connectAgent(false);
  assert.equal((await server.command("cmd-restart", AgentCommand.Restart)).ok, true);
  await until(() => dispatched(first).length === 1, "the restart arrived");
  await server.drop(first);

  const second = await server.connectAgent(false);
  assert.equal((await server.command("cmd-lock")).ok, true);
  await until(() => dispatched(second).length > 0, "the lock arrived");
  assert.deepEqual(dispatched(second), ["cmd-lock"]);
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
  await until(() => dispatched(agent).length > 0, "the new command arrived");
  assert.deepEqual(dispatched(agent), ["cmd-now"]);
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
  await until(() => dispatched(agent).length > 0, "the new command arrived");
  assert.deepEqual(dispatched(agent), ["cmd-new"]);

  await server.modules.commands.expireStale();
  assert.equal(await server.status("cmd-old"), "failed");
  const entry = (await server.modules.commands.list("adam")).find((command) => command.commandId === "cmd-old");
  assert.equal(entry?.output, "The PC did not come back in time, so this was not run.");
});

test("[SP05-C05] a command id cannot be used again to replace an earlier command", async (t) => {
  const server = await start(t);
  const agent = await server.connectAgent();
  assert.equal((await server.command("cmd-same", AgentCommand.Lock)).ok, true);
  const again = await server.command("cmd-same", AgentCommand.Shutdown);
  assert.deepEqual(again, { ok: false, message: "That command was already sent. Try again." });
  assert.deepEqual(dispatched(agent), ["cmd-same"]);
});

test("[SP05-C05] a connection that stops answering is closed, a live one stays", async (t) => {
  const server = await start(t, 50);
  const dead = await server.connect({ autoPong: false } as WebSocket.ClientOptions);
  await until(() => dead.socket.readyState === WebSocket.CLOSED, "the silent connection is closed");
  assert.equal(server.phone.socket.readyState, WebSocket.OPEN);
});
