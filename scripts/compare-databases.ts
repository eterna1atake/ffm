#!/usr/bin/env tsx
/**
 * Row-count diff between the local docker MySQL (ffm-mysql) and DATABASE_URL
 * (Prisma Postgres). Run it after a migration to prove nothing was dropped.
 *
 * Usage: npm run db:compare
 */
import { PrismaClient } from "@prisma/client";
import { execSync } from "node:child_process";
import { loadEnvConfig } from "@next/env";
import { MIGRATION_TABLES } from "./migration-tables";

loadEnvConfig(process.cwd());

function localCount(table: string): number {
  const out = execSync(
    `docker exec ffm-mysql mysql -uroot ffm_wms -N -e "SELECT COUNT(*) FROM \\\`${table}\\\`;"`,
    { encoding: "utf8" },
  );
  return Number(out.trim());
}

async function main() {
  const prisma = new PrismaClient();
  const diffs: Array<{ table: string; mysql: number; postgres: number }> = [];

  try {
    for (const { table } of MIGRATION_TABLES) {
      const mysql = localCount(table);
      const rows = await prisma.$queryRawUnsafe<Array<{ count: bigint }>>(
        `SELECT COUNT(*) AS "count" FROM "${table}"`,
      );
      const postgres = Number(rows[0]?.count ?? 0);
      if (mysql !== postgres) diffs.push({ table, mysql, postgres });
      console.log(
        `${table.padEnd(28)} mysql=${String(mysql).padStart(5)}  postgres=${String(postgres).padStart(5)}` +
          `${mysql === postgres ? "" : "  *DIFF*"}`,
      );
    }

    console.log("\n---");
    console.log(diffs.length === 0 ? "All table counts match." : `${diffs.length} table(s) differ.`);
    if (diffs.length > 0) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
