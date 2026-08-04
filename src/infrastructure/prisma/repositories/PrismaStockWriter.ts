import type { LotQcStatus, LotStatus, Prisma } from "@prisma/client";
import type { IStockWriter, StockLineRef } from "../../../application/inventory/ports/IStockWriter";
import { DomainError } from "../../../domain/shared/errors/DomainError";

type Tx = Prisma.TransactionClient;

/**
 * All balance mutations are conditional updates that include the expected
 * `version` and the arithmetic guard in the WHERE clause. Zero affected rows
 * therefore means either a concurrent writer (OPTIMISTIC_LOCK_FAILURE) or an
 * overdraw (INSUFFICIENT_STOCK) — never a silent negative balance.
 */
export class PrismaStockWriter implements IStockWriter {
  constructor(private readonly tx: Tx) {}

  async receive(input: { lotId: string; zoneId: string; quantityUnits: number }) {
    const existing = await this.tx.lotStockLine.findUnique({
      where: { zoneId_lotId: { zoneId: input.zoneId, lotId: input.lotId } },
    });

    if (!existing) {
      const created = await this.tx.lotStockLine.create({
        data: { lotId: input.lotId, zoneId: input.zoneId, quantityUnits: input.quantityUnits },
      });
      return {
        stockLineId: created.id,
        quantityBefore: 0,
        quantityAfter: created.quantityUnits,
        version: created.version,
      };
    }

    const updated = await this.tx.lotStockLine.update({
      where: { id: existing.id },
      data: { quantityUnits: { increment: input.quantityUnits }, version: { increment: 1 } },
    });
    return {
      stockLineId: updated.id,
      quantityBefore: existing.quantityUnits,
      quantityAfter: updated.quantityUnits,
      version: updated.version,
    };
  }

  async reserve(input: StockLineRef & { quantityUnits: number }) {
    const affected = await this.tx.$executeRaw`
      UPDATE "LotStockLine"
      SET "reservedUnits" = "reservedUnits" + ${input.quantityUnits}, "version" = "version" + 1
      WHERE "id" = ${input.stockLineId}
        AND "version" = ${input.expectedVersion}
        AND "quantityUnits" - "reservedUnits" >= ${input.quantityUnits}
    `;
    if (affected === 0) await this.diagnose(input, "reserve");
    return { version: input.expectedVersion + 1 };
  }

  async release(input: StockLineRef & { quantityUnits: number }) {
    const affected = await this.tx.$executeRaw`
      UPDATE "LotStockLine"
      SET "reservedUnits" = "reservedUnits" - ${input.quantityUnits}, "version" = "version" + 1
      WHERE "id" = ${input.stockLineId}
        AND "version" = ${input.expectedVersion}
        AND "reservedUnits" >= ${input.quantityUnits}
    `;
    if (affected === 0) await this.diagnose(input, "release");
    return { version: input.expectedVersion + 1 };
  }

  async issue(input: StockLineRef & { quantityUnits: number }) {
    const before = await this.tx.lotStockLine.findUnique({ where: { id: input.stockLineId } });
    if (!before) throw new DomainError("LOT_NOT_FOUND", undefined, { stockLineId: input.stockLineId });

    const affected = await this.tx.$executeRaw`
      UPDATE "LotStockLine"
      SET "quantityUnits" = "quantityUnits" - ${input.quantityUnits},
          "reservedUnits" = "reservedUnits" - ${input.quantityUnits},
          "version" = "version" + 1
      WHERE "id" = ${input.stockLineId}
        AND "version" = ${input.expectedVersion}
        AND "reservedUnits" >= ${input.quantityUnits}
        AND "quantityUnits" >= ${input.quantityUnits}
    `;
    if (affected === 0) await this.diagnose(input, "issue");

    return {
      quantityBefore: before.quantityUnits,
      quantityAfter: before.quantityUnits - input.quantityUnits,
      version: input.expectedVersion + 1,
    };
  }

  async writeOff(input: StockLineRef & { quantityUnits: number }) {
    const before = await this.tx.lotStockLine.findUnique({ where: { id: input.stockLineId } });
    if (!before) throw new DomainError("LOT_NOT_FOUND", undefined, { stockLineId: input.stockLineId });

    const affected = await this.tx.$executeRaw`
      UPDATE "LotStockLine"
      SET "quantityUnits" = "quantityUnits" - ${input.quantityUnits}, "version" = "version" + 1
      WHERE "id" = ${input.stockLineId}
        AND "version" = ${input.expectedVersion}
        AND "quantityUnits" - "reservedUnits" >= ${input.quantityUnits}
    `;
    if (affected === 0) await this.diagnose(input, "writeOff");

    return {
      quantityBefore: before.quantityUnits,
      quantityAfter: before.quantityUnits - input.quantityUnits,
      version: input.expectedVersion + 1,
    };
  }

  async writeOn(input: StockLineRef & { quantityUnits: number }) {
    const before = await this.tx.lotStockLine.findUnique({ where: { id: input.stockLineId } });
    if (!before) throw new DomainError("LOT_NOT_FOUND", undefined, { stockLineId: input.stockLineId });

    const affected = await this.tx.lotStockLine.updateMany({
      where: { id: input.stockLineId, version: input.expectedVersion },
      data: { quantityUnits: { increment: input.quantityUnits }, version: { increment: 1 } },
    });
    if (affected.count === 0) await this.diagnose(input, "writeOn");

    return {
      quantityBefore: before.quantityUnits,
      quantityAfter: before.quantityUnits + input.quantityUnits,
      version: input.expectedVersion + 1,
    };
  }

  async setLotStatus(input: {
    lotId: string;
    status: string;
    qcStatus?: string;
    qcCompletedAt?: Date | null;
    expectedVersion?: number;
  }) {
    const affected = await this.tx.lot.updateMany({
      where: {
        id: input.lotId,
        ...(input.expectedVersion === undefined ? {} : { version: input.expectedVersion }),
      },
      data: {
        status: input.status as LotStatus,
        ...(input.qcStatus ? { qcStatus: input.qcStatus as LotQcStatus } : {}),
        ...(input.qcCompletedAt === undefined ? {} : { qcCompletedAt: input.qcCompletedAt }),
        version: { increment: 1 },
      },
    });
    if (affected.count === 0) {
      throw new DomainError("OPTIMISTIC_LOCK_FAILURE", undefined, { lotId: input.lotId });
    }
    const lot = await this.tx.lot.findUniqueOrThrow({ where: { id: input.lotId }, select: { version: true } });
    return { version: lot.version };
  }

  /** Turns "0 rows affected" into the specific reason the caller can act on. */
  private async diagnose(input: StockLineRef & { quantityUnits: number }, operation: string): Promise<never> {
    const line = await this.tx.lotStockLine.findUnique({ where: { id: input.stockLineId } });
    if (!line) throw new DomainError("LOT_NOT_FOUND", undefined, { stockLineId: input.stockLineId });
    if (line.version !== input.expectedVersion) {
      throw new DomainError("OPTIMISTIC_LOCK_FAILURE", undefined, {
        stockLineId: input.stockLineId,
        expected: input.expectedVersion,
        actual: line.version,
        operation,
      });
    }
    throw new DomainError("INSUFFICIENT_STOCK", undefined, {
      stockLineId: input.stockLineId,
      operation,
      requestedUnits: input.quantityUnits,
      onHandUnits: line.quantityUnits,
      reservedUnits: line.reservedUnits,
      availableUnits: Math.max(line.quantityUnits - line.reservedUnits, 0),
    });
  }
}
