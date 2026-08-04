import { PrismaClient } from "@prisma/client";
import { loadEnvConfig } from "@next/env";
import { MATERIAL_MASTER, ZONE_LETTERS } from "../src/infrastructure/master-data/material-master";

loadEnvConfig(process.cwd());

type Check = { name: string; ok: boolean; detail: string };

/**
 * Post-migration gate. Fails the `db:setup` chain when the physical layout or the
 * inventory invariants are wrong, so a broken database never reaches the app.
 */
async function run() {
  const prisma = new PrismaClient();
  const checks: Check[] = [];

  try {
    const expectedZones = MATERIAL_MASTER.length * ZONE_LETTERS.length;
    const [materials, containers, zones, labels] = await Promise.all([
      prisma.material.count({ where: { isActive: true } }),
      prisma.container.count({ where: { isActive: true } }),
      prisma.zone.count({ where: { isActive: true } }),
      prisma.locationQrCode.count({ where: { status: "ACTIVE" } }),
    ]);

    checks.push({
      name: "materials",
      ok: materials === MATERIAL_MASTER.length,
      detail: `${materials}/${MATERIAL_MASTER.length} active`,
    });
    checks.push({
      name: "containers",
      ok: containers === MATERIAL_MASTER.length,
      detail: `${containers}/${MATERIAL_MASTER.length} active`,
    });
    checks.push({ name: "zones", ok: zones === expectedZones, detail: `${zones}/${expectedZones} active` });
    checks.push({ name: "location QR labels", ok: labels === expectedZones, detail: `${labels}/${expectedZones} active` });

    const negative = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS "count" FROM "LotStockLine"
      WHERE "quantityUnits" < 0 OR "reservedUnits" < 0 OR "reservedUnits" > "quantityUnits"
    `;
    const negativeCount = Number(negative[0]?.count ?? 0);
    checks.push({
      name: "stock line invariants",
      ok: negativeCount === 0,
      detail: negativeCount === 0 ? "0 <= reserved <= onHand holds" : `${negativeCount} violating rows`,
    });

    const orphanZones = await prisma.zone.count({ where: { container: { isActive: false }, isActive: true } });
    checks.push({
      name: "no active zone in inactive container",
      ok: orphanZones === 0,
      detail: `${orphanZones} orphans`,
    });

    const overCapacity = await prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS "count" FROM (
        SELECT line."zoneId", SUM(line."quantityUnits") AS "storedUnits", zone."capacityUnits"
        FROM "LotStockLine" line
        INNER JOIN "Zone" zone ON zone."id" = line."zoneId"
        GROUP BY line."zoneId", zone."capacityUnits"
        HAVING SUM(line."quantityUnits") > zone."capacityUnits"
      ) breached
    `;
    const breachedCount = Number(overCapacity[0]?.count ?? 0);
    checks.push({
      name: "zone capacity not exceeded",
      ok: breachedCount === 0,
      detail: breachedCount === 0 ? "all zones within capacity" : `${breachedCount} zones over capacity`,
    });
  } finally {
    await prisma.$disconnect();
  }

  for (const check of checks) {
    console.log(`${check.ok ? "PASS" : "FAIL"}  ${check.name} — ${check.detail}`);
  }
  if (checks.some((check) => !check.ok)) {
    console.error("Database verification failed.");
    process.exitCode = 1;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
