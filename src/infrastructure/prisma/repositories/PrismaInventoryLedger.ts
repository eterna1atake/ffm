import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type {
  IInventoryLedger,
  LedgerEntry,
  LedgerHistoryEntry,
} from "../../../application/inventory/ports/IInventoryLedger";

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

export class PrismaInventoryLedger implements IInventoryLedger {
  constructor(private readonly tx: Tx) {}

  async append(entry: LedgerEntry) {
    const transactionNumber = transactionNumberFor(entry.idempotencyKey);

    // ON CONFLICT DO NOTHING rather than catch-the-violation: on Postgres a
    // failed INSERT aborts the transaction, and a replayed entry still needs to
    // be read back below.
    const inserted = await this.tx.inventoryTransaction.createMany({
      data: [
        {
          transactionNumber,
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
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 1) return { transactionNumber };

    // Nothing inserted: only a duplicate *idempotency key* counts as a replay.
    // A conflict on any other unique column is a real defect, so the absence of a
    // row for this key is surfaced rather than swallowed.
    const existing = await this.tx.inventoryTransaction.findUnique({
      where: { idempotencyKey: entry.idempotencyKey },
      select: { transactionNumber: true },
    });
    if (existing) return existing;

    throw new Error(
      `Ledger insert was skipped without a row for idempotency key ${entry.idempotencyKey} — ` +
        `another unique column (transactionNumber ${transactionNumber}) already holds this value.`,
    );
  }

  async listSince(query: { from: Date; types?: Parameters<IInventoryLedger["listSince"]>[0]["types"] }) {
    const rows = await this.tx.inventoryTransaction.findMany({
      where: {
        performedAt: { gte: query.from },
        ...(query.types?.length ? { transactionType: { in: query.types } } : {}),
      },
      orderBy: { performedAt: "asc" },
      select: { transactionType: true, quantityUnits: true, performedAt: true },
    });
    return rows;
  }

  async listRemovals(query: { limit?: number; search?: string } = {}): Promise<LedgerHistoryEntry[]> {
    const search = query.search?.trim();
    const rows = await this.tx.inventoryTransaction.findMany({
      where: {
        transactionType: "REMOVAL",
        ...(search
          ? {
              OR: [
                { transactionNumber: { contains: search } },
                { lot: { lotNumber: { contains: search } } },
                { material: { sku: { contains: search } } },
                { material: { name: { contains: search } } },
                { reason: { contains: search } },
              ],
            }
          : {}),
      },
      orderBy: { performedAt: "desc" },
      take: query.limit ?? 50,
      include: {
        material: { select: { sku: true, name: true, displayUnit: true } },
        lot: { select: { lotNumber: true } },
        container: { select: { code: true } },
        // Removal always writes the origin zone into sourceZoneId.
        sourceZone: { select: { qrZoneCode: true } },
      },
    });

    return rows.map((row) => ({
      transactionNumber: row.transactionNumber,
      transactionType: row.transactionType,
      materialSku: row.material.sku,
      materialName: row.material.name,
      displayUnit: row.material.displayUnit,
      lotId: row.lotId,
      lotNumber: row.lot.lotNumber,
      containerCode: row.container.code,
      qrZoneCode: row.sourceZone?.qrZoneCode ?? null,
      quantityUnits: row.quantityUnits,
      quantityBefore: row.quantityBefore,
      quantityAfter: row.quantityAfter,
      reason: row.reason,
      referenceType: row.referenceType,
      referenceId: row.referenceId,
      performedBy: row.performedBy,
      performedAt: row.performedAt,
    }));
  }
}
