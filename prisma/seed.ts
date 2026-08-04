import { PrismaClient, type ZoneCode } from "@prisma/client";
import { loadEnvConfig } from "@next/env";
import {
  MATERIAL_MASTER,
  SEED_USERS,
  ZONE_LETTERS,
  locationPayload,
} from "../src/infrastructure/master-data/material-master";
import { DEFAULT_INSPECTION_TESTS } from "../src/infrastructure/quality/default-inspection-tests";
import { hashPassword } from "../src/infrastructure/auth/password";

loadEnvConfig(process.cwd());

/**
 * Idempotent master-data seed: materials, containers, zones, printed QR labels
 * and role accounts. Safe to re-run; it never touches inventory balances.
 */
async function seedMasterData(prisma: PrismaClient) {
  for (const material of MATERIAL_MASTER) {
    await prisma.material.upsert({
      where: { id: material.id },
      update: {
        sku: material.sku,
        name: material.name,
        packageType: material.packageType,
        displayUnit: material.displayUnit,
        weightPerPackage: material.weightPerPackage,
        isActive: true,
      },
      create: {
        id: material.id,
        sku: material.sku,
        name: material.name,
        packageType: material.packageType,
        displayUnit: material.displayUnit,
        weightPerPackage: material.weightPerPackage,
        isActive: true,
      },
    });

    await prisma.container.upsert({
      where: { id: material.containerCode },
      update: { code: material.containerCode, materialId: material.id, isActive: true },
      create: { id: material.containerCode, code: material.containerCode, materialId: material.id, isActive: true },
    });

    for (const [index, letter] of ZONE_LETTERS.entries()) {
      const zoneId = `zone-${material.containerCode.toLowerCase()}-${letter.toLowerCase()}`;
      const payload = locationPayload(material.sku, material.containerCode, letter);

      await prisma.zone.upsert({
        where: { containerId_number: { containerId: material.containerCode, number: index + 1 } },
        update: {
          code: letter as ZoneCode,
          displayName: `Zone ${letter}`,
          qrZoneCode: `Z${letter}`,
          capacityUnits: material.zoneCapacityUnits,
          isActive: true,
          isBlocked: false,
        },
        create: {
          id: zoneId,
          containerId: material.containerCode,
          number: index + 1,
          code: letter as ZoneCode,
          displayName: `Zone ${letter}`,
          qrZoneCode: `Z${letter}`,
          capacityUnits: material.zoneCapacityUnits,
        },
      });

      await prisma.locationQrCode.upsert({
        where: { payload },
        update: { zoneId, schemaVersion: "V1", qrType: "LOCATION", status: "ACTIVE", labelVersion: "V3" },
        create: { zoneId, payload, schemaVersion: "V1", qrType: "LOCATION", status: "ACTIVE", labelVersion: "V3" },
      });
    }
  }

  // Dev credentials only. Override with SEED_USER_PASSWORD; never ship the default.
  const password = process.env.SEED_USER_PASSWORD?.trim() || "ffm-dev-password";
  for (const user of SEED_USERS) {
    const passwordHash = await hashPassword(password);
    await prisma.user.upsert({
      where: { username: user.username },
      update: { displayName: user.displayName, role: user.role, isActive: true },
      create: { username: user.username, displayName: user.displayName, role: user.role, passwordHash },
    });
  }

  // Anything outside the master list is deactivated rather than deleted, so
  // historical receipts and ledger rows keep their foreign keys.
  const activeIds = MATERIAL_MASTER.map((material) => material.id);
  const activeContainers = MATERIAL_MASTER.map((material) => material.containerCode);
  await prisma.material.updateMany({ where: { id: { notIn: activeIds } }, data: { isActive: false } });
  await prisma.container.updateMany({ where: { code: { notIn: activeContainers } }, data: { isActive: false } });
  await prisma.locationQrCode.updateMany({
    where: { zone: { container: { code: { notIn: activeContainers } } } },
    data: { status: "REVOKED" },
  });
}

async function ensureMissingInspectionTests(prisma: PrismaClient) {
  const shelfLife = DEFAULT_INSPECTION_TESTS.find((test) => test.code === "REMAINING_SHELF_LIFE");
  if (!shelfLife) return;

  const templates = await prisma.inspectionTemplate.findMany({ select: { id: true } });
  for (const template of templates) {
    const exists = await prisma.inspectionTestDefinition.findFirst({
      where: { inspectionTemplateId: template.id, code: shelfLife.code },
      select: { id: true },
    });
    if (exists) continue;

    const lotMatch = await prisma.inspectionTestDefinition.findFirst({
      where: { inspectionTemplateId: template.id, code: "LOT_NUMBER_MATCH" },
      select: { displayOrder: true },
    });
    const displayOrder = (lotMatch?.displayOrder ?? 3) + 1;

    await prisma.inspectionTestDefinition.create({
      data: {
        inspectionTemplateId: template.id,
        code: shelfLife.code,
        name: shelfLife.name,
        description: shelfLife.description,
        resultType: shelfLife.resultType,
        isRequired: shelfLife.isRequired,
        unit: shelfLife.unit ?? null,
        minimumValue: shelfLife.minimumValue ?? null,
        maximumValue: shelfLife.maximumValue ?? null,
        allowedValuesJson: shelfLife.allowedValues ?? undefined,
        failureBlocksPass: shelfLife.failureBlocksPass,
        displayOrder,
      },
    });
  }
}

async function main() {
  const prisma = new PrismaClient();
  try {
    await seedMasterData(prisma);
    await ensureMissingInspectionTests(prisma);
    const [materials, containers, zones, labels, users] = await Promise.all([
      prisma.material.count({ where: { isActive: true } }),
      prisma.container.count({ where: { isActive: true } }),
      prisma.zone.count({ where: { isActive: true } }),
      prisma.locationQrCode.count({ where: { status: "ACTIVE" } }),
      prisma.user.count({ where: { isActive: true } }),
    ]);
    console.log(
      `Seeded: ${materials} materials, ${containers} containers, ${zones} zones, ${labels} QR labels, ${users} users.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
