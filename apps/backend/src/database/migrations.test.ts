import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { newDb } from "pg-mem";
import { Logger } from "../core/logger.js";
import { createPostgresDatabase, type PostgresDatabase } from "./database.js";

// dist/database/migrations.test.js -> apps/backend/migrations
const REAL_MIGRATIONS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../migrations");
const RELEASE_0_3 = ["0001_initial_schema.sql", "0002_add_mac_address_to_agents.sql"];

async function copyMigrations(target: string, only?: readonly string[]): Promise<void> {
  const names = (await fs.readdir(REAL_MIGRATIONS)).filter((name) => name.endsWith(".sql"));
  for (const name of names) {
    if (!only || only.includes(name)) {
      await fs.copyFile(path.join(REAL_MIGRATIONS, name), path.join(target, name));
    }
  }
}

function openDatabase(migrationsDir: string): PostgresDatabase {
  const pool = new (newDb({ noAstCoverageCheck: true }).adapters.createPg().Pool)();
  return createPostgresDatabase(
    { url: "postgres://raiko:test@localhost:5432/raiko_test", sslMode: "disable" },
    new Logger("test"),
    { pool, migrationsDir },
  );
}

async function columns(database: PostgresDatabase, table: string): Promise<string[]> {
  const result = await database.query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns WHERE table_name = $1`,
    [table],
  );
  return result.rows.map((row) => row.column_name);
}

async function assertAccountsSchema(database: PostgresDatabase): Promise<void> {
  const users = await columns(database, "users");
  for (const column of ["password_hash", "is_admin", "email_verified"]) {
    assert.ok(users.includes(column), `users.${column} is missing`);
  }
  assert.ok((await columns(database, "agents")).includes("user_id"), "agents.user_id is missing");
  assert.ok((await columns(database, "agents")).includes("credential_hash"), "agents.credential_hash is missing");
  assert.ok((await columns(database, "auth_keys")).includes("api_key"), "auth_keys is missing");
  assert.ok((await columns(database, "email_verification_tokens")).includes("token"), "email_verification_tokens is missing");
  assert.ok((await columns(database, "agent_claim_codes")).includes("code_hash"), "agent_claim_codes is missing");
  assert.ok((await columns(database, "user_settings")).includes("settings"), "user_settings is missing");
}

async function snapshot(database: PostgresDatabase) {
  const history = await database.query(`SELECT filename, checksum FROM schema_migrations ORDER BY filename`);
  const users = await database.query(`SELECT id, email, is_admin, email_verified FROM users ORDER BY id`);
  const agents = await database.query(`SELECT id, user_id, mac_address FROM agents ORDER BY id`);
  return { history: history.rows, users: users.rows, agents: agents.rows };
}

test("[SP04-C01] the accounts migrations build the schema on an empty database", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "raiko-migrations-"));
  const database = openDatabase(dir);
  try {
    await copyMigrations(dir);
    const applied = await database.migrate();

    assert.equal(applied.length, 10);
    assert.deepEqual(applied.slice(2), [
      "0003_add_auth_to_users.sql",
      "0004_create_auth_keys.sql",
      "0005_create_email_verification_tokens.sql",
      "0006_add_user_id_to_agents.sql",
      "0007_create_agent_claim_codes.sql",
      "0008_create_user_settings.sql",
      "0009_add_delivered_at_to_commands.sql",
      "0010_give_each_agent_its_own_credential.sql",
    ]);
    await assertAccountsSchema(database);
  } finally {
    await database.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("[SP04-C01] a 0.3 database upgrades in place and keeps its rows", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "raiko-migrations-"));
  const database = openDatabase(dir);
  try {
    await copyMigrations(dir, RELEASE_0_3);
    assert.equal((await database.migrate()).length, 2);
    await database.query(
      `INSERT INTO users (id, email, display_name) VALUES
        ('operator-admin', 'operator@raiko.local', 'Operator'),
        ('someone', 'someone@raiko.local', 'Someone')`,
    );
    await database.query(
      `INSERT INTO agents (id, name, platform, status, connected_at, last_seen_at, mac_address)
        VALUES ('agent-1', 'Desk PC', 'windows', 'offline', NOW(), NOW(), 'AA:BB:CC:DD:EE:FF')`,
    );

    await copyMigrations(dir);
    assert.deepEqual(await database.listPendingMigrations(), [
      "0003_add_auth_to_users.sql",
      "0004_create_auth_keys.sql",
      "0005_create_email_verification_tokens.sql",
      "0006_add_user_id_to_agents.sql",
      "0007_create_agent_claim_codes.sql",
      "0008_create_user_settings.sql",
      "0009_add_delivered_at_to_commands.sql",
      "0010_give_each_agent_its_own_credential.sql",
    ]);
    await database.migrate();
    await assertAccountsSchema(database);

    const { users, agents } = await snapshot(database);
    assert.deepEqual(users, [
      { id: "operator-admin", email: "operator@raiko.local", is_admin: true, email_verified: true },
      { id: "someone", email: "someone@raiko.local", is_admin: false, email_verified: false },
    ]);
    assert.deepEqual(agents, [{ id: "agent-1", user_id: null, mac_address: "AA:BB:CC:DD:EE:FF" }]);
  } finally {
    await database.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("[SP04-C01] running the migrations a second time changes nothing", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "raiko-migrations-"));
  const database = openDatabase(dir);
  try {
    await copyMigrations(dir);
    await database.migrate();
    await database.query(
      `INSERT INTO users (id, email, display_name, password_hash) VALUES ('u1', 'u1@raiko.local', 'U1', 'hash')`,
    );
    const before = await snapshot(database);

    assert.deepEqual(await database.migrate(), []);
    assert.deepEqual(await snapshot(database), before);
    assert.equal(before.history.length, 10);
  } finally {
    await database.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
