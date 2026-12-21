import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { AgentCommand, ClientEventType, ServerEventType, type RaikoEnvelope } from "@raiko/shared-types";
import type { BackendConfig } from "../config/env.js";
import { Logger } from "../core/logger.js";
import type { PostgresDatabase } from "../database/database.js";
import { createInMemoryDatabase } from "../database/test-database.js";
import { hashAgentCredential, newAgentCredential } from "../modules/devices/agent-credential.js";
import { generateJWT } from "../utils/jwt.js";
import type { Mailer } from "../utils/email.js";
import { createApp } from "./create-app.js";
import { attachWebSocketGateway } from "./websocket-gateway.js";

process.env.JWT_SECRET ??= "test-secret";

export const testConfig: BackendConfig = {
  environment: "test",
  host: "127.0.0.1",
  port: 0,
  activityLimit: 50,
  commandLimit: 50,
  logLevel: "error",
  runMigrations: true,
  database: { url: "postgres://raiko:test@localhost:5432/raiko_test", sslMode: "disable" },
  bootstrapUser: { id: "operator-admin", email: "admin@raiko.local", displayName: "R.A.I.K.O Operator" },
  tts: { piperPath: "/usr/bin/piper", voicesDir: "/tmp/piper-voices" },
};

export const silentMailer: Mailer = { async sendVerificationEmail() {} };

export function bearer(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

/** An enrolled PC with a readable ID. Returns the credential it connects with. */
export async function addAgent(database: PostgresDatabase, id: string, owner: string | null, name = id): Promise<string> {
  const credential = newAgentCredential();
  await database.query(
    `INSERT INTO agents (id, user_id, name, platform, status, connected_at, last_seen_at, credential_hash)
     VALUES ($1, $2, $3, 'windows', 'offline', $4, $4, $5)`,
    [id, owner, name, new Date().toISOString(), hashAgentCredential(credential)],
  );
  return credential;
}

export async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, `timed out waiting until ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** A socket that keeps everything it receives, so a test can also check what did not arrive. */
export class TestClient {
  readonly received: RaikoEnvelope<unknown>[] = [];
  closeCode: number | undefined;

  constructor(readonly socket: WebSocket) {
    socket.on("message", (raw) => this.received.push(JSON.parse(raw.toString()) as RaikoEnvelope<unknown>));
    socket.on("close", (code) => (this.closeCode = code));
  }

  send(type: ClientEventType, payload: unknown): void {
    this.socket.send(JSON.stringify({ type, payload }));
  }

  ofType<T>(type: ServerEventType): T[] {
    return this.received.filter((envelope) => envelope.type === type).map((envelope) => envelope.payload as T);
  }

  /** The newest message of a type once `check` accepts it. */
  async next<T>(type: ServerEventType, check: (payload: T) => boolean = () => true): Promise<T> {
    let found: T | undefined;
    await until(() => {
      found = this.ofType<T>(type).reverse().find(check);
      return found !== undefined;
    }, `a ${type} message arrived`);
    return found!;
  }
}

/** A listening server on an in-memory database. */
export async function startTestServer(options: { pingMs?: number } = {}) {
  const logger = new Logger("test", { minLevel: "error", sink: () => {} });
  const database = createInMemoryDatabase(logger);
  const { app, modules } = await createApp(testConfig, { logger, database, mailer: silentMailer });
  attachWebSocketGateway(app.server, modules, logger, database, options.pingMs);
  await app.listen({ host: "127.0.0.1", port: 0 });
  const url = `ws://127.0.0.1:${(app.server.address() as AddressInfo).port}/ws`;
  const clients: TestClient[] = [];

  async function open(address: string, socketOptions: WebSocket.ClientOptions): Promise<TestClient> {
    const client = new TestClient(new WebSocket(address, socketOptions));
    clients.push(client);
    await new Promise((resolve, reject) => client.socket.once("open", resolve).once("error", reject));
    return client;
  }

  const server = {
    app,
    modules,
    database,
    url,
    open,
    connect: (token: string, socketOptions: WebSocket.ClientOptions = {}) =>
      open(url, { headers: bearer(token), ...socketOptions }),

    async account(id: string) {
      const email = `${id}@raiko.local`;
      await database.query(
        `INSERT INTO users (id, email, display_name, password_hash, email_verified) VALUES ($1, $2, $3, 'x', TRUE)`,
        [id, email, id],
      );
      const jwt = generateJWT(id, email, false);
      return { id, jwt, headers: bearer(jwt) };
    },

    addAgent: (id: string, owner: string | null, name?: string) => addAgent(database, id, owner, name),

    async connectAgent(credential: string, registration: Record<string, unknown> = {}): Promise<TestClient> {
      const agent = await server.connect(credential);
      agent.send(ClientEventType.AgentRegister, {
        agentId: "ignored",
        name: "ignored",
        platform: "windows",
        supportedCommands: [AgentCommand.Lock],
        ...registration,
      });
      await agent.next(ServerEventType.AgentStatus);
      return agent;
    },

    async connectPhone(jwt: string, deviceId: string): Promise<TestClient> {
      const phone = await server.connect(jwt);
      phone.send(ClientEventType.DeviceRegister, { deviceId, name: deviceId, platform: "android", kind: "mobile" });
      await phone.next(ServerEventType.DeviceState);
      return phone;
    },

    async owner(agentId: string): Promise<string | null | undefined> {
      const result = await database.query<{ user_id: string | null }>(`SELECT user_id FROM agents WHERE id = $1`, [
        agentId,
      ]);
      return result.rows[0]?.user_id;
    },

    async close(): Promise<void> {
      for (const client of clients) client.socket.terminate();
      await app.close();
      await database.close();
    },
  };
  return server;
}

export type TestServer = Awaited<ReturnType<typeof startTestServer>>;
