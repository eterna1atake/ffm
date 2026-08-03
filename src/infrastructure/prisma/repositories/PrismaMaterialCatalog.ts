import type { Prisma } from "@prisma/client";
import type { IMaterialCatalog, MaterialSummary } from "../../../application/inventory/ports/IMaterialCatalog";

type Tx = Prisma.TransactionClient;

const include = { containers: { where: { isActive: true }, take: 1 } } as const;

type Row = Prisma.MaterialGetPayload<{ include: typeof include }>;

function toSummary(row: Row): MaterialSummary {
  const container = row.containers[0];
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    packageType: row.packageType,
    displayUnit: row.displayUnit,
    weightPerPackage: Number(row.weightPerPackage),
    containerId: container?.id ?? null,
    containerCode: container?.code ?? null,
  };
}

export class PrismaMaterialCatalog implements IMaterialCatalog {
  constructor(private readonly tx: Tx) {}

  async listActive() {
    const rows = await this.tx.material.findMany({
      where: { isActive: true },
      include,
      orderBy: { sku: "asc" },
    });
    return rows.map(toSummary);
  }

  async findById(materialId: string) {
    const row = await this.tx.material.findFirst({ where: { id: materialId, isActive: true }, include });
    return row ? toSummary(row) : null;
  }
}
