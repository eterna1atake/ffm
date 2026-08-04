#!/usr/bin/env tsx
/**
 * Export every row of the local docker-compose MySQL (ffm_wms) to a JSON snapshot.
 *
 * Runs independently of the checked-in datasource provider: it writes a throwaway
 * MySQL copy of prisma/schema.prisma to a temp dir, generates a client there, and
 * reads through that. So it keeps working after schema.prisma has moved to Postgres.
 *
 * Usage:
 *   npm run db:export-mysql
 *   npm run db:export-mysql -- --out prisma/snapshots/other.json
 *   LEGACY_MYSQL_URL="mysql://root:@127.0.0.1:3307/ffm_wms" npm run db:export-mysql
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadEnvConfig } from "@next/env";
import { DEFAULT_SNAPSHOT_PATH, MIGRATION_TABLES, type SnapshotFile } from "./migration-tables";

loadEnvConfig(process.cwd());

const DEFAULT_MYSQL_URL = "mysql://root:@127.0.0.1:3307/ffm_wms";

function argValue(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

/** A MySQL-provider copy of the real schema, with the client emitted into `dir`. */
function writeLegacySchema(dir: string) {
  const schemaPath = join(process.cwd(), "prisma", "schema.prisma");
  const original = readFileSync(schemaPath, "utf8");

  const legacy = original
    .replace(/provider\s*=\s*"(mysql|postgresql)"/, 'provider = "mysql"')
    .replace(
      /generator client \{/,
      `generator client {\n  output = "${join(dir, "client")}"`,
    );

  const legacyPath = join(dir, "schema.prisma");
  writeFileSync(legacyPath, legacy, "utf8");
  return legacyPath;
}

function generateLegacyClient(schemaPath: string) {
  console.log("Generating a temporary MySQL client...");
  const result = spawnSync("npx", ["prisma", "generate", "--schema", schemaPath], {
    encoding: "utf8",
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error(["prisma generate failed.", result.stderr?.trim(), result.stdout?.trim()].filter(Boolean).join("\n"));
  }
}

async function main() {
  const url = process.env.LEGACY_MYSQL_URL ?? DEFAULT_MYSQL_URL;
  const outPath = resolve(process.cwd(), argValue("out") ?? DEFAULT_SNAPSHOT_PATH);

  // Inside node_modules on purpose: `prisma generate` walks up from the schema to
  // find package.json, and a schema under /tmp makes it try to install Prisma at /.
  const workDir = join(process.cwd(), "node_modules", ".ffm-legacy-mysql");
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  try {
    const schemaPath = writeLegacySchema(workDir);
    generateLegacyClient(schemaPath);

    type Delegate = { findMany: (args: unknown) => Promise<Record<string, unknown>[]> };
    type LegacyClient = Record<string, Delegate> & { $disconnect: () => Promise<void> };

    const require = createRequire(import.meta.url);
    const { PrismaClient } = require(join(workDir, "client")) as {
      PrismaClient: new (options: unknown) => LegacyClient;
    };
    const prisma = new PrismaClient({ datasources: { db: { url } } });

    console.log(`Reading ${url}`);
    const tables: SnapshotFile["tables"] = {};
    try {
      for (const { delegate, table } of MIGRATION_TABLES) {
        const rows = await prisma[delegate].findMany({ orderBy: { id: "asc" } });
        tables[table] = rows;
        console.log(`${table.padEnd(28)} ${String(rows.length).padStart(5)} rows`);
      }
    } finally {
      await prisma.$disconnect();
    }

    const snapshot: SnapshotFile = {
      exportedAt: new Date().toISOString(),
      // Password stripped: the snapshot is a data artifact, not a credential store.
      source: url.replace(/\/\/([^@]*)@/, "//***@"),
      tables,
    };

    mkdirSync(dirname(outPath), { recursive: true });
    // Prisma Decimal and Date both serialise through toJSON (string / ISO-8601),
    // which is exactly what createMany accepts on the way back in.
    writeFileSync(outPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");

    const total = Object.values(tables).reduce((sum, rows) => sum + rows.length, 0);
    console.log(`\nWrote ${total} rows across ${MIGRATION_TABLES.length} tables to ${outPath}`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
