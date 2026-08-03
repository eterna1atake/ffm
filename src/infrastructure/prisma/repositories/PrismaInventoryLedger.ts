import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { IInventoryLedger, LedgerEntry } from "../../../application/inventory/ports/IInventoryLedger";

type Tx = Prisma.TransactionClient;

/**
 * Derived from the whole idempotency key, so it is stable across retries and
 * cannot collide between two entries whose keys share a suffix (a transfer's
 * OUT and IN halves, for example).
 */
function transactionNumberFor(idempotencyKey: string) {
  const digest = createHash("sha1").update(idempotencyKey).digest("hex").slice(0, 12).toUpperCase();
  return `INV-${digest}`;
}

function conflictsOn(error: Prisma.PrismaClientKnownRequestError, column: string) {
  const target = error.meta?.target;
  if (typeof target === "string") return target.includes(column);
  if (Array.isArray(target)) return target.includes(column);
  return false;
}

export class PrismaInventoryLedger implements IInventoryLedger {
  constructor(private readonly tx: Tx) {}

  async append(entry: LedgerEntry) {
    try {
      return await this.tx.inventoryTransaction.create({
        data: {
          transactionNumber: transactionNumberFor(entry.idempotencyKey),
          transactionType: entry.transactionType,
          materialId: entry.materialId,
          lotId: entry.lotId,
          containerId: entry.containerId,
          sourceZoneId: entry.sourceZoneId ?? null,
          destinationZoneId: entry.destinationZoneId ?? null,
          quantityUnits: entry.quantityUnits,
          quantityBefore: entry.quantityBefore,
          quantityAfter: entry.quantityAfter,
          referenceType: entry.referenceType,
          referenceId: entry.referenceId,
          reason: entry.reason ?? null,
          performedBy: entry.performedBy,
          idempotencyKey: entry.idempotencyKey,
        },
        select: { transactionNumber: true },
      });
    } catch (error) {
      // Only a duplicate *idempotency key* is a replay. Any other unique violation
      // is a real defect and must not be swallowed.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002" &&
        conflictsOn(error, "idempotencyKey")
      ) {
        return this.tx.inventoryTransaction.findUniqueOrThrow({
          where: { idempotencyKey: entry.idempotencyKey },
          select: { transactionNumber: true },
        });
      }
      throw error;
    }
  }
}
