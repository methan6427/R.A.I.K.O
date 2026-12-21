import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import tls from "node:tls";
import { fileURLToPath } from "node:url";
import { newDb } from "pg-mem";
import { Logger } from "../core/logger.js";
import { readDatabaseSslCa } from "../config/env.js";
import { createPostgresDatabase, databaseSslOptions, migrationChecksums } from "./database.js";

const MIGRATION = "CREATE TABLE notes (\n  id TEXT PRIMARY KEY\n);\n";
const FILENAME = "0001_notes.sql";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

async function setUp(fileText: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "raiko-migrations-"));
  await fs.writeFile(path.join(dir, FILENAME), fileText, "utf8");
  const pool = new (newDb({ noAstCoverageCheck: true }).adapters.createPg().Pool)();
  const database = createPostgresDatabase(
    { url: "postgres://raiko:test@localhost:5432/raiko_test", sslMode: "disable" },
    new Logger("test"),
    { pool, migrationsDir: dir },
  );
  return { database, dir };
}

async function recordApplied(database: Awaited<ReturnType<typeof setUp>>["database"], checksum: string) {
  await database.query(`CREATE TABLE notes (id TEXT PRIMARY KEY)`);
  await database.query(
    `CREATE TABLE schema_migrations (filename TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`,
  );
  await database.query(`INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)`, [FILENAME, checksum]);
}

test("[SP05-C01] the same migration matches with LF or CRLF line endings, an edit does not", () => {
  const lf = migrationChecksums(MIGRATION);
  const crlf = migrationChecksums(MIGRATION.replace(/\n/g, "\r\n"));

  assert.equal(lf.checksum, crlf.checksum);
  assert.ok(lf.accepted.has(sha256(MIGRATION.replace(/\n/g, "\r\n"))));
  assert.ok(crlf.accepted.has(sha256(MIGRATION)));
  assert.ok(!lf.accepted.has(sha256(MIGRATION.replace("notes", "notez"))));
});

test("[SP05-C01] history written from a Linux checkout is trusted by a Windows checkout", async () => {
  const { database, dir } = await setUp(MIGRATION.replace(/\n/g, "\r\n"));
  try {
    await recordApplied(database, sha256(MIGRATION));
    assert.deepEqual(await database.listPendingMigrations(), []);
  } finally {
    await database.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("[SP05-C01] history written from a Windows checkout is trusted by a Linux checkout", async () => {
  const { database, dir } = await setUp(MIGRATION);
  try {
    await recordApplied(database, sha256(MIGRATION.replace(/\n/g, "\r\n")));
    assert.deepEqual(await database.listPendingMigrations(), []);
  } finally {
    await database.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("[SP05-C01] an applied migration whose SQL changed still stops the backend", async () => {
  const { database, dir } = await setUp(MIGRATION.replace("id TEXT", "id INTEGER"));
  try {
    await recordApplied(database, sha256(MIGRATION));
    await assert.rejects(database.listPendingMigrations(), /Checksum mismatch for applied migration 0001_notes\.sql/);
  } finally {
    await database.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("[SP05-C01] a new migration runs once and records the LF checksum", async () => {
  const { database, dir } = await setUp(MIGRATION.replace(/\n/g, "\r\n"));
  try {
    assert.deepEqual(await database.migrate(), [FILENAME]);
    assert.deepEqual(await database.migrate(), []);
    const rows = await database.query<{ checksum: string }>(`SELECT checksum FROM schema_migrations`);
    assert.deepEqual(rows.rows, [{ checksum: sha256(MIGRATION) }]);
  } finally {
    await database.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("[SP05-C01] TLS is off when disabled and always verifies certificates when required", () => {
  assert.equal(databaseSslOptions({ sslMode: "disable", sslCa: "ignored" }), undefined);
  assert.deepEqual(databaseSslOptions({ sslMode: "require" }), { rejectUnauthorized: true });
});

test("[SP05-C01] a configured CA is trusted on top of Node's own list, not instead of it", () => {
  const pem = readDatabaseSslCa("certs/supabase-root-2021.crt", backendRoot);
  assert.ok(pem);
  const options = databaseSslOptions({ sslMode: "require", sslCa: pem });

  assert.equal(options?.rejectUnauthorized, true);
  assert.equal(options?.ca?.length, tls.rootCertificates.length + 1);
  assert.equal(options?.ca?.at(-1), pem);
});

test("[SP05-C01] the shipped Supabase CA is the 2021 root, and a bad CA file stops startup", () => {
  const pem = readDatabaseSslCa("certs/supabase-root-2021.crt", backendRoot) ?? "";
  const certificate = new X509Certificate(pem);
  assert.match(certificate.subject, /CN=Supabase Root 2021 CA/);
  assert.equal(
    certificate.fingerprint256,
    "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA",
  );

  assert.equal(readDatabaseSslCa(undefined, backendRoot), undefined);
  assert.throws(() => readDatabaseSslCa("certs/missing.crt", backendRoot), /cannot be read/);
  assert.throws(() => readDatabaseSslCa("package.json", backendRoot), /not a PEM certificate/);
});
