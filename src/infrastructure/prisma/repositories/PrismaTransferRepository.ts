import { Prisma } from "@prisma/client";
import type {
  ITransferRepository,
  TransferListItem,
  TransferReservationType,
} from "../../../application/transfer/ports/ITransferRepository";
import { StockTransfer, type StockTransferProps } from "../../../domain/transfer/entities/StockTransfer";
import { DomainError } from "../../../domain/shared/errors/DomainError";

type Tx = Prisma.TransactionClient;

const include = {
  material: true,
  lot: true,
  sourceZone: { include: { container: true } },
  destinationZone: { include: { container: true } },
} as const;

type Row = Prisma.StockTransferGetPayload<{ include: typeof include }>;

function toProps(row: Row): StockTransferProps {
  return {
    id: row.id,
    transferNumber: row.transferNumber,
    materialId: row.materialId,
    materialSku: row.material.sku,
    materialName: row.material.name,
    displayUnit: row.material.displayUnit,
    quantityUnits: row.quantityUnits,
    status: row.status,
    reasonCode: row.reasonCode,
    note: row.note,
    source: row.sourceZone
      ? {
          zoneId: row.sourceZone.id,
          zoneNumber: row.sourceZone.number,
          qrZoneCode: row.sourceZone.qrZoneCode,
          containerId: row.sourceZone.containerId,
          containerCode: row.sourceZone.container.code,
          stockLineId: row.sourceStockLineId,
          lotId: row.lotId,
          lotNumber: row.lot?.lotNumber ?? null,
        }
      : null,
    destination: row.destinationZone
      ? {
          zoneId: row.destinationZone.id,
          zoneNumber: row.destinationZone.number,
          qrZoneCode: row.destinationZone.qrZoneCode,
          containerId: row.destinationZone.containerId,
          containerCode: row.destinationZone.container.code,
        }
      : null,
    lotVerified: row.lotVerified,
    reservationExpiresAt: row.reservationExpiresAt,
    createdBy: row.createdBy,
    confirmedBy: row.confirmedBy,
    confirmedAt: row.confirmedAt,
    cancelledReason: row.cancelledReason,
    version: row.version,
  };
}

export class PrismaTransferRepository implements ITransferRepository {
  constructor(private readonly tx: Tx) {}

  async create(transfer: StockTransfer, input: { idempotencyKey: string }) {
    const props = transfer.snapshot();
    await this.tx.stockTransfer.create({
      data: {
        id: props.id,
        transferNumber: props.transferNumber,
        materialId: props.materialId,
        quantityUnits: props.quantityUnits,
        unit: props.displayUnit,
        reasonCode: props.reasonCode,
        note: props.note,
        status: props.status,
        createdBy: props.createdBy,
        version: props.version,
        idempotencyKey: input.idempotencyKey,
      },
    });
  }

  async findByIdempotencyKey(key: string) {
    const row = await this.tx.stockTransfer.findUnique({ where: { idempotencyKey: key }, include });
    return row ? StockTransfer.rehydrate(toProps(row)) : null;
  }

  async findById(id: string, options?: { lock?: boolean }) {
    if (options?.lock) {
      await this.tx.$queryRaw`SELECT "id" FROM "StockTransfer" WHERE "id" = ${id} FOR UPDATE`;
    }
    const row = await this.tx.stockTransfer.findUnique({ where: { id }, include });
    return row ? StockTransfer.rehydrate(toProps(row)) : null;
  }

  async save(transfer: StockTransfer, expectedVersion: number) {
    const props = transfer.snapshot();
    const affected = await this.tx.stockTransfer.updateMany({
      where: { id: props.id, version: expectedVersion },
      data: {
        status: props.status,
        lotId: props.source?.lotId ?? null,
        sourceStockLineId: props.source?.stockLineId ?? null,
        sourceZoneId: props.source?.zoneId ?? null,
        destinationZoneId: props.destination?.zoneId ?? null,
        lotVerified: props.lotVerified,
        reservationExpiresAt: props.reservationExpiresAt,
        confirmedBy: props.confirmedBy,
        confirmedAt: props.confirmedAt,
        cancelledReason: props.cancelledReason,
        note: props.note,
        reasonCode: props.reasonCode,
        version: { increment: 1 },
      },
    });
    if (affected.count === 0) {
      throw new DomainError("OPTIMISTIC_LOCK_FAILURE", undefined, {
        transferId: props.id,
        expected: expectedVersion,
      });
    }
  }

  async list(query?: { status?: string[]; limit?: number }) {
    const rows = await this.tx.stockTransfer.findMany({
      where: query?.status?.length ? { status: { in: query.status as Row["status"][] } } : {},
      include,
      orderBy: { createdAt: "desc" },
      take: query?.limit ?? 100,
    });
    return rows.map(
      (row): TransferListItem => ({
        id: row.id,
        transferNumber: row.transferNumber,
        materialSku: row.material.sku,
        materialName: row.material.name,
        displayUnit: row.material.displayUnit,
        quantityUnits: row.quantityUnits,
        status: row.status,
        sourceZone: row.sourceZone ? `${row.sourceZone.container.code} · ${row.sourceZone.qrZoneCode}` : null,
        destinationZone: row.destinationZone
          ? `${row.destinationZone.container.code} · ${row.destinationZone.qrZoneCode}`
          : null,
        lotNumber: row.lot?.lotNumber ?? null,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
        confirmedAt: row.confirmedAt,
        reservationExpiresAt: row.reservationExpiresAt,
      }),
    );
  }

  async putReservation(input: {
    transferId: string;
    type: TransferReservationType;
    zoneId: string;
    stockLineId?: string | null;
    quantityUnits: number;
    expiresAt: Date;
  }) {
    const values = {
      zoneId: input.zoneId,
      stockLineId: input.stockLineId ?? null,
      quantityUnits: input.quantityUnits,
      status: "ACTIVE" as const,
      expiresAt: input.expiresAt,
    };
    await this.tx.transferReservation.upsert({
      where: { transferId_type: { transferId: input.transferId, type: input.type } },
      update: values,
      create: { transferId: input.transferId, type: input.type, ...values },
    });
  }

  async closeReservations(input: { transferId: string; status: "CONSUMED" | "RELEASED" | "EXPIRED" }) {
    await this.tx.transferReservation.updateMany({
      where: { transferId: input.transferId, status: "ACTIVE" },
      data: { status: input.status },
    });
  }

  async findExpiredReservations(input: { now: Date; limit?: number }) {
    const rows = await this.tx.stockTransfer.findMany({
      where: {
        status: { in: ["RESERVED", "READY_TO_CONFIRM"] },
        reservationExpiresAt: { lte: input.now },
      },
      include,
      take: input.limit ?? 100,
    });
    return rows.map(toProps);
  }
}
