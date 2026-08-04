#!/usr/bin/env tsx
/**
 * Load a MySQL snapshot (see export-mysql-snapshot.ts) into DATABASE_URL, which
 * must be the Postgres target. Tables are inserted in foreign-key order.
 *
 * Usage:
 *   npm run db:import-postgres
 *   npm run db:import-postgres -- --dry-run
 *   npm run db:import-postgres -- --truncate      # wipe target tables first
 *   npm run db:import-postgres -- --in prisma/snapshots/other.json
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Prisma, PrismaClient } from "@prisma/client";
import { loadEnvConfig } from "@next/env";
import { DEFAULT_SNAPSHOT_PATH, MIGRATION_TABLES, type SnapshotFile } from "./migration-tables";

loadEnvConfig(process.cwd());

const args = new Set(process.argv.slice(2));

function argValue(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

/**
 * Nullable Json columns cannot take a plain `null` through createMany — Prisma
 * requires the explicit DbNull marker to distinguish SQL NULL from JSON null.
 */
function jsonFieldsByModel() {
  const map = new Map<string, string[]>();
  for (const model of Prisma.dmmf.datamodel.models) {
    const fields = model.fields.filter((field) => field.type === "Json").map((field) => field.name);
    if (fields.length) map.set(model.name, fields);
  }
  return map;
}

function prepare(rows: Record<string, unknown>[], jsonFields: string[] | undefined) {
  if (!jsonFields?.length) return rows;
  return rows.map((row) => {
    const copy = { ...row };
    for (const field of jsonFields) {
      if (copy[field] === null) copy[field] = Prisma.DbNull;
    }
    return copy;
  });
}

async function main() {
  const dryRun = args.has("--dry-run");
  const truncate = args.has("--truncate");
  const snapshotPath = resolve(process.cwd(), argValue("in") ?? DEFAULT_SNAPSHOT_PATH);

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set.");
  if (!databaseUrl.startsWith("postgres")) {
    throw new Error(`DATABASE_URL is not a Postgres URL: ${databaseUrl.split(":")[0]}`);
  }

  const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8")) as SnapshotFile;
  const total = Object.values(snapshot.tables).reduce((sum, rows) => sum + rows.length, 0);
  console.log(`Snapshot ${snapshotPath}`);
  console.log(`Exported ${snapshot.exportedAt} from ${snapshot.source} — ${total} rows\n`);

  if (dryRun) {
    for (const { table } of MIGRATION_TABLES) {
      console.log(`${table.padEnd(28)} ${String(snapshot.tables[table]?.length ?? 0).padStart(5)} rows`);
    }
    console.log("\nDry run — nothing written.");
    return;
  }

  const prisma = new PrismaClient();
  const jsonFields = jsonFieldsByModel();

  try {
    if (truncate) {
      const list = MIGRATION_TABLES.map(({ table }) => `"${table}"`).join(", ");
      console.log("Truncating target tables...");
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} CASCADE`);
    }

    for (const { delegate, table } of MIGRATION_TABLES) {
      const rows = prepare(snapshot.tables[table] ?? [], jsonFields.get(table));
      if (!rows.length) {
        console.log(`${table.padEnd(28)}     0 rows (skipped)`);
        continue;
      }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const result = await (prisma as any)[delegate].createMany({ data: rows });
      console.log(`${table.padEnd(28)} ${String(result.count).padStart(5)} rows`);
    }

    console.log("\nVerifying row counts against the snapshot...");
    const mismatches: string[] = [];
    for (const { delegate, table } of MIGRATION_TABLES) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const count = await (prisma as any)[delegate].count();
      const expected = snapshot.tables[table]?.length ?? 0;
      if (count !== expected) mismatches.push(`${table}: expected ${expected}, found ${count}`);
    }

    if (mismatches.length) {
      throw new Error(`Row counts differ after import:\n  ${mismatches.join("\n  ")}`);
    }
    console.log(`All ${MIGRATION_TABLES.length} tables match the snapshot (${total} rows).`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
