import { Prisma } from "@prisma/client";
import type {
  IProductionRepository,
  ProductionBatchListItem,
  TraceabilityRow,
} from "../../../application/production/ports/IProductionRepository";
import { ProductionBatch, type ProductionBatchProps } from "../../../domain/production/entities/ProductionBatch";
import { DomainError } from "../../../domain/shared/errors/DomainError";

type Tx = Prisma.TransactionClient;

const include = {
  bomLines: { orderBy: { createdAt: "asc" } },
  materialIssues: { include: { pickOrder: { select: { id: true } } } },
} as const;

type Row = Prisma.ProductionBatchGetPayload<{ include: typeof include }>;

function toProps(row: Row): ProductionBatchProps {
  return {
    id: row.id,
    batchNumber: row.batchNumber,
    productSku: row.productSku,
    productName: row.productName,
    plannedUnits: row.plannedUnits,
    status: row.status,
    scheduledAt: row.scheduledAt,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    cancelledAt: row.cancelledAt,
    note: row.note,
    createdBy: row.createdBy,
    version: row.version,
    bomLines: row.bomLines.map((line) => ({
      id: line.id,
      materialId: line.materialId,
      unitsPerBatch: Number(line.unitsPerBatch),
      requiredUnits: line.requiredUnits,
    })),
    issues: row.materialIssues.map((issue) => ({
      id: issue.id,
      bomLineId: issue.bomLineId,
      materialId: issue.materialId,
      requiredUnits: issue.requiredUnits,
      issuedUnits: issue.issuedUnits,
      status: issue.status,
      issuedAt: issue.issuedAt,
      issuedBy: issue.issuedBy,
      pickOrderId: issue.pickOrder?.id ?? null,
    })),
  };
}

export class PrismaProductionRepository implements IProductionRepository {
  constructor(private readonly tx: Tx) {}

  async create(batch: ProductionBatch, input: { idempotencyKey: string }) {
    const props = batch.snapshot();
    await this.tx.productionBatch.create({
      data: {
        id: props.id,
        batchNumber: props.batchNumber,
        productSku: props.productSku,
        productName: props.productName,
        plannedUnits: props.plannedUnits,
        status: props.status,
        scheduledAt: props.scheduledAt,
        note: props.note,
        createdBy: props.createdBy,
        version: props.version,
        idempotencyKey: input.idempotencyKey,
        bomLines: {
          create: props.bomLines.map((line) => ({
            id: line.id,
            materialId: line.materialId,
            unitsPerBatch: new Prisma.Decimal(line.unitsPerBatch),
            requiredUnits: line.requiredUnits,
          })),
        },
      },
    });
  }

  async findByIdempotencyKey(key: string) {
    const row = await this.tx.productionBatch.findUnique({ where: { idempotencyKey: key }, include });
    return row ? ProductionBatch.rehydrate(toProps(row)) : null;
  }

  async findById(id: string, options?: { lock?: boolean }) {
    if (options?.lock) {
      await this.tx.$queryRaw`SELECT id FROM ProductionBatch WHERE id = ${id} FOR UPDATE`;
    }
    const row = await this.tx.productionBatch.findUnique({ where: { id }, include });
    return row ? ProductionBatch.rehydrate(toProps(row)) : null;
  }

  async findByPickOrderId(pickOrderId: string) {
    const pick = await this.tx.pickOrder.findUnique({
      where: { id: pickOrderId },
      select: { materialIssue: { select: { batchId: true } } },
    });
    const batchId = pick?.materialIssue?.batchId;
    return batchId ? this.findById(batchId, { lock: true }) : null;
  }

  async save(batch: ProductionBatch, expectedVersion: number) {
    const props = batch.snapshot();
    const affected = await this.tx.productionBatch.updateMany({
      where: { id: props.id, version: expectedVersion },
      data: {
        status: props.status,
        startedAt: props.startedAt,
        completedAt: props.completedAt,
        cancelledAt: props.cancelledAt,
        note: props.note,
        version: { increment: 1 },
      },
    });
    if (affected.count === 0) {
      throw new DomainError("OPTIMISTIC_LOCK_FAILURE", undefined, { batchId: props.id, expected: expectedVersion });
    }

    for (const issue of props.issues) {
      const values = {
        batchId: props.id,
        bomLineId: issue.bomLineId,
        materialId: issue.materialId,
        requiredUnits: issue.requiredUnits,
        issuedUnits: issue.issuedUnits,
        status: issue.status,
        issuedAt: issue.issuedAt,
        issuedBy: issue.issuedBy,
      };
      await this.tx.materialIssue.upsert({
        where: { id: issue.id },
        update: values,
        create: { id: issue.id, ...values },
      });
    }
  }

  async list(query?: { status?: string[]; limit?: number }) {
    const rows = await this.tx.productionBatch.findMany({
      where: query?.status?.length ? { status: { in: query.status as Row["status"][] } } : {},
      include: { materialIssues: { select: { status: true } } },
      orderBy: { scheduledAt: "desc" },
      take: query?.limit ?? 100,
    });
    return rows.map(
      (row): ProductionBatchListItem => ({
        id: row.id,
        batchNumber: row.batchNumber,
        productSku: row.productSku,
        productName: row.productName,
        plannedUnits: row.plannedUnits,
        status: row.status,
        scheduledAt: row.scheduledAt,
        startedAt: row.startedAt,
        completedAt: row.completedAt,
        issueCount: row.materialIssues.length,
        issuedCount: row.materialIssues.filter((issue) => issue.status === "ISSUED").length,
      }),
    );
  }

  async traceability(batchId: string): Promise<TraceabilityRow[]> {
    const issues = await this.tx.materialIssue.findMany({
      where: { batchId },
      include: {
        material: true,
        pickOrder: {
          include: {
            allocations: {
              where: { status: { in: ["PICKED", "SHORT_PICKED"] } },
              include: { lot: true, zone: { include: { container: true } } },
              orderBy: { sequence: "asc" },
            },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    });

    return issues.map((issue) => ({
      materialId: issue.materialId,
      materialSku: issue.material.sku,
      materialName: issue.material.name,
      requiredUnits: issue.requiredUnits,
      issuedUnits: issue.issuedUnits,
      issueStatus: issue.status,
      pickOrderId: issue.pickOrder?.id ?? null,
      pickNumber: issue.pickOrder?.pickNumber ?? null,
      pickStatus: issue.pickOrder?.status ?? null,
      lots: (issue.pickOrder?.allocations ?? []).map((line) => ({
        lotId: line.lotId,
        lotNumber: line.lot.lotNumber,
        supplierName: line.lot.supplierName,
        expiryAt: line.lot.expiryAt,
        receivedAt: line.lot.receivedAt,
        pickedUnits: line.pickedUnits,
        containerCode: line.zone.container.code,
        qrZoneCode: line.zone.qrZoneCode,
        confirmedAt: line.confirmedAt,
      })),
    }));
  }

  async linkPickOrder(input: { materialIssueId: string; pickOrderId: string }) {
    await this.tx.pickOrder.update({
      where: { id: input.pickOrderId },
      data: { materialIssueId: input.materialIssueId },
    });
  }
}
