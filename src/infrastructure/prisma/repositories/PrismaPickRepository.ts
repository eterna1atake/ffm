import { Prisma } from "@prisma/client";
import type {
  IPickRepository,
  PickOrderListItem,
} from "../../../application/picking/ports/IPickRepository";
import { PickOrder, type PickOrderProps } from "../../../domain/picking/entities/PickOrder";
import { DomainError } from "../../../domain/shared/errors/DomainError";

type Tx = Prisma.TransactionClient;

const orderInclude = {
  material: true,
  allocations: {
    orderBy: { sequence: "asc" },
    include: { lot: true, zone: { include: { container: true } } },
  },
} as const;

type OrderRow = Prisma.PickOrderGetPayload<{ include: typeof orderInclude }>;

function toProps(row: OrderRow): PickOrderProps {
  return {
    id: row.id,
    pickNumber: row.pickNumber,
    materialId: row.materialId,
    materialSku: row.material.sku,
    materialName: row.material.name,
    displayUnit: row.material.displayUnit,
    destination: row.destination,
    requestedUnits: row.requestedUnits,
    allocatedUnits: row.allocatedUnits,
    pickedUnits: row.pickedUnits,
    shortageUnits: row.shortageUnits,
    status: row.status,
    requestedBy: row.requestedBy,
    note: row.note,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    cancelledAt: row.cancelledAt,
    cancelledReason: row.cancelledReason,
    version: row.version,
    allocations: row.allocations.map((line) => ({
      id: line.id,
      sequence: line.sequence,
      stockLineId: line.stockLineId,
      lotId: line.lotId,
      zoneId: line.zoneId,
      lotNumber: line.lot.lotNumber,
      containerId: line.zone.containerId,
      containerCode: line.zone.container.code,
      materialSku: row.material.sku,
      qrZoneCode: line.zone.qrZoneCode,
      zoneNumber: line.zone.number,
      plannedUnits: line.plannedUnits,
      pickedUnits: line.pickedUnits,
      status: line.status,
      locationVerified: line.locationVerified,
      lotVerified: line.lotVerified,
      effectiveExpiry: line.effectiveExpiry,
      shortPickReason: line.shortPickReason,
      confirmedAt: line.confirmedAt,
    })),
  };
}

export class PrismaPickRepository implements IPickRepository {
  constructor(private readonly tx: Tx) {}

  async create(order: PickOrder, input: { idempotencyKey: string }) {
    const props = order.snapshot();
    await this.tx.pickOrder.create({
      data: {
        id: props.id,
        pickNumber: props.pickNumber,
        materialId: props.materialId,
        destination: props.destination,
        requestedUnits: props.requestedUnits,
        allocatedUnits: props.allocatedUnits,
        pickedUnits: props.pickedUnits,
        shortageUnits: props.shortageUnits,
        status: props.status,
        requestedBy: props.requestedBy,
        note: props.note,
        version: props.version,
        idempotencyKey: input.idempotencyKey,
      },
    });
  }

  async findByIdempotencyKey(key: string) {
    const row = await this.tx.pickOrder.findUnique({ where: { idempotencyKey: key }, include: orderInclude });
    return row ? PickOrder.rehydrate(toProps(row)) : null;
  }

  async findById(id: string, options?: { lock?: boolean }) {
    if (options?.lock) {
      await this.tx.$queryRaw`SELECT "id" FROM "PickOrder" WHERE "id" = ${id} FOR UPDATE`;
    }
    const row = await this.tx.pickOrder.findUnique({ where: { id }, include: orderInclude });
    return row ? PickOrder.rehydrate(toProps(row)) : null;
  }

  async saveHeader(order: PickOrder, expectedVersion: number) {
    const props = order.snapshot();
    const affected = await this.tx.pickOrder.updateMany({
      where: { id: props.id, version: expectedVersion },
      data: {
        status: props.status,
        allocatedUnits: props.allocatedUnits,
        pickedUnits: props.pickedUnits,
        shortageUnits: props.shortageUnits,
        startedAt: props.startedAt,
        completedAt: props.completedAt,
        cancelledAt: props.cancelledAt,
        cancelledReason: props.cancelledReason,
        note: props.note,
        version: { increment: 1 },
      },
    });
    if (affected.count === 0) {
      throw new DomainError("OPTIMISTIC_LOCK_FAILURE", undefined, {
        pickOrderId: props.id,
        expected: expectedVersion,
      });
    }
  }

  /**
   * Header + allocations. Allocations are upserted by id and anything the domain
   * dropped during a replan is deleted, so the stored plan always equals the
   * aggregate's plan.
   */
  async save(order: PickOrder, expectedVersion: number) {
    await this.saveHeader(order, expectedVersion);
    const props = order.snapshot();
    const keep = props.allocations.map((line) => line.id);

    await this.tx.pickAllocation.deleteMany({
      where: { pickOrderId: props.id, ...(keep.length ? { id: { notIn: keep } } : {}) },
    });

    for (const line of props.allocations) {
      const values = {
        stockLineId: line.stockLineId,
        lotId: line.lotId,
        zoneId: line.zoneId,
        sequence: line.sequence,
        plannedUnits: line.plannedUnits,
        pickedUnits: line.pickedUnits,
        status: line.status,
        locationVerified: line.locationVerified,
        lotVerified: line.lotVerified,
        effectiveExpiry: line.effectiveExpiry,
        shortPickReason: line.shortPickReason,
        confirmedAt: line.confirmedAt,
      };
      await this.tx.pickAllocation.upsert({
        where: { id: line.id },
        update: values,
        create: { id: line.id, pickOrderId: props.id, ...values },
      });
    }
  }

  async list(query?: { status?: string[]; requestedBy?: string; materialId?: string; limit?: number }) {
    const rows = await this.tx.pickOrder.findMany({
      where: {
        ...(query?.status?.length ? { status: { in: query.status as OrderRow["status"][] } } : {}),
        ...(query?.requestedBy ? { requestedBy: query.requestedBy } : {}),
        ...(query?.materialId ? { materialId: query.materialId } : {}),
      },
      include: { material: true },
      orderBy: { createdAt: "desc" },
      take: query?.limit ?? 100,
    });
    return rows.map(
      (row): PickOrderListItem => ({
        id: row.id,
        pickNumber: row.pickNumber,
        materialSku: row.material.sku,
        materialName: row.material.name,
        displayUnit: row.material.displayUnit,
        destination: row.destination,
        requestedUnits: row.requestedUnits,
        allocatedUnits: row.allocatedUnits,
        pickedUnits: row.pickedUnits,
        shortageUnits: row.shortageUnits,
        status: row.status,
        requestedBy: row.requestedBy,
        createdAt: row.createdAt,
        startedAt: row.startedAt,
        completedAt: row.completedAt,
        cancelledAt: row.cancelledAt,
      }),
    );
  }

  async findActiveForUser(userId: string) {
    const row = await this.tx.pickOrder.findFirst({
      where: { requestedBy: userId, status: "IN_PROGRESS" },
      include: orderInclude,
      orderBy: { createdAt: "desc" },
    });
    return row ? toProps(row) : null;
  }
}
