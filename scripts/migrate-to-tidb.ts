#!/usr/bin/env tsx
/**
 * Migrate all data from local docker-compose MySQL (ffm-mysql) to DATABASE_URL (TiDB Cloud).
 *
 * Usage:
 *   npm run db:migrate-to-tidb
 *   npm run db:migrate-to-tidb -- --dry-run
 *   npm run db:migrate-to-tidb -- --skip-reset   # keep existing TiDB rows (may fail on duplicates)
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

type DbTarget = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  sslMode: "REQUIRED" | "DISABLED";
};

function parseDatabaseUrl(raw: string): DbTarget {
  const url = new URL(raw);
  const database = url.pathname.replace(/^\//, "");
  if (!database) {
    throw new Error("DATABASE_URL must include a database name.");
  }

  const sslaccept = url.searchParams.get("sslaccept");
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 3306,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    sslMode: sslaccept === "strict" || sslaccept === "accept_invalid_certs" ? "REQUIRED" : "DISABLED",
  };
}

function run(command: string, options?: { input?: string; env?: NodeJS.ProcessEnv }) {
  const result = spawnSync(command, {
    shell: true,
    encoding: "utf8",
    input: options?.input,
    env: { ...process.env, ...options?.env },
  });

  if (result.status !== 0) {
    const stderr = result.stderr?.trim();
    const stdout = result.stdout?.trim();
    throw new Error([`Command failed: ${command}`, stderr, stdout].filter(Boolean).join("\n"));
  }

  return result.stdout ?? "";
}

function assertLocalMysqlRunning() {
  const status = run("docker inspect -f '{{.State.Running}}' ffm-mysql").trim();
  if (status !== "true") {
    throw new Error("Local container ffm-mysql is not running. Start it with: docker compose up -d mysql");
  }
}

function dumpLocalDatabase(dumpPath: string) {
  console.log("Dumping local docker MySQL (ffm_wms)...");
  const sql = run(
    "docker exec ffm-mysql mysqldump -uroot ffm_wms " +
      "--single-transaction " +
      "--no-create-info " +
      "--skip-triggers " +
      "--set-gtid-purged=OFF " +
      "--no-tablespaces " +
      "--hex-blob " +
      "--complete-insert",
  );

  writeFileSync(dumpPath, sql, "utf8");
  const sizeKb = Math.round(sql.length / 1024);
  console.log(`Dump written (${sizeKb} KiB).`);
}

function listLocalTables(): string[] {
  const out = run(
    "docker exec ffm-mysql mysql -uroot ffm_wms -N -e \"SELECT table_name FROM information_schema.tables WHERE table_schema='ffm_wms' AND table_type='BASE TABLE' ORDER BY table_name;\"",
  );
  return out
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

function truncateRemoteTables(target: DbTarget, tables: string[]) {
  console.log(`Truncating ${tables.length} remote tables before import...`);
  const statements = [
    "SET FOREIGN_KEY_CHECKS=0;",
    ...tables.map((table) => `TRUNCATE TABLE \`${table}\`;`),
    "SET FOREIGN_KEY_CHECKS=1;",
  ].join("\n");

  runMysql(target, statements);
}

function runMysql(target: DbTarget, sql: string) {
  const args = [
    "run",
    "--rm",
    "-i",
    "mysql:8.0",
    "mysql",
    `-h${target.host}`,
    `-P${target.port}`,
    `-u${target.user}`,
    `-p${target.password}`,
    `--ssl-mode=${target.sslMode}`,
    target.database,
  ];

  const result = spawnSync("docker", args, {
    encoding: "utf8",
    input: sql,
    env: process.env,
  });

  if (result.status !== 0) {
    throw new Error(
      ["MySQL client failed.", result.stderr?.trim(), result.stdout?.trim()].filter(Boolean).join("\n"),
    );
  }
}

function ensureRemoteSchema() {
  console.log("Ensuring remote schema matches prisma/schema.prisma...");
  run("npx prisma db push");
}

function importToRemote(dumpPath: string, target: DbTarget) {
  console.log(`Importing into ${target.host}:${target.port}/${target.database}...`);

  const sql = readFileSync(dumpPath, "utf8");
  const wrapped = [
    "SET FOREIGN_KEY_CHECKS=0;",
    "SET UNIQUE_CHECKS=0;",
    sql,
    "SET UNIQUE_CHECKS=1;",
    "SET FOREIGN_KEY_CHECKS=1;",
  ].join("\n");

  runMysql(target, wrapped);
  console.log("Import completed.");
}

function verifyRemote() {
  console.log("Verifying remote database...");
  run("npm run db:verify");
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run");
  const skipReset = args.has("--skip-reset");

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set.");
  }

  const target = parseDatabaseUrl(databaseUrl);
  if (target.host === "localhost" || target.host === "127.0.0.1") {
    throw new Error(
      "DATABASE_URL still points to localhost. Point .env to TiDB Cloud before running this migration.",
    );
  }

  assertLocalMysqlRunning();

  const workDir = mkdtempSync(join(tmpdir(), "ffm-migrate-"));
  const dumpPath = join(workDir, "ffm_wms.sql");

  try {
    dumpLocalDatabase(dumpPath);

    if (dryRun) {
      console.log(`Dry run complete. Dump kept at ${dumpPath}`);
      return;
    }

    ensureRemoteSchema();
    const tables = listLocalTables();

    if (!skipReset) {
      truncateRemoteTables(target, tables);
    } else {
      console.log("Skipping remote truncate (--skip-reset).");
    }

    importToRemote(dumpPath, target);
    verifyRemote();
    console.log("Migration to TiDB Cloud finished successfully.");
  } finally {
    if (!dryRun) {
      rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
