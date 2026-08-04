import type { StockLot } from "../../../domain/inventory/entities/StockLot";
import {
  REMOVED_LOT_STATUS,
  StockRemovalPolicy,
  type RemovalCategory,
} from "../../../domain/inventory/services/StockRemovalPolicy";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import { LocationQr } from "../../../domain/shared/value-objects/LocationQr";
import type { UseCaseContext } from "../../shared/UseCaseContext";

/**
 * Removing stock destroys value and cannot be undone, so it sits with the roles
 * that answer for the physical count: QC (rejected material) and supervision
 * (expiry write-offs). ADMIN inherits both.
 */
const REMOVAL_ROLES = ["QC_INSPECTOR", "SUPERVISOR"] as const;

const REFERENCE_TYPE = "LOT_REMOVAL";

export type RemovableLotView = {
  lotId: string;
  lotNumber: string;
  category: RemovalCategory;
  materialId: string;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  containerCode: string;
  onHandUnits: number;
  reservedUnits: number;
  status: string;
  qcStatus: string;
  expiryAt: string;
  effectiveExpiry: string;
  expiryState: string;
  daysUntilExpiry: number;
  receivedAt: string;
  locations: { zoneId: string; qrZoneCode: string; zoneNumber: number; quantityUnits: number }[];
  /** `null` when the lot can be removed right now; otherwise why it cannot. */
  blockedReason: string | null;
  /**
   * A QC rejection also stages a return to the supplier. Both are valid exits for
   * the same units, so the screen shows the open return instead of silently
   * letting a removal strand it — the operator decides which one is real.
   */
  openReturn: { returnNumber: string; status: string } | null;
};

/** Groups the per-zone balances the stock reader returns back into whole lots. */
function groupByLot(lines: StockLot[]) {
  const groups = new Map<string, StockLot[]>();
  for (const line of lines) {
    const group = groups.get(line.lotId);
    if (group) group.push(line);
    else groups.set(line.lotId, [line]);
  }
  return [...groups.values()];
}

function toView(
  ctx: UseCaseContext,
  lines: StockLot[],
  policy: StockRemovalPolicy,
  now: Date,
  openReturns: Map<string, { returnNumber: string; status: string }>,
): RemovableLotView {
  const first = lines[0];
  return {
    lotId: first.lotId,
    lotNumber: first.lotNumber,
    category: policy.categoryFor(first, now)!,
    materialId: first.materialId,
    materialSku: first.materialSku,
    materialName: first.materialName,
    displayUnit: first.displayUnit,
    containerCode: first.containerCode,
    onHandUnits: lines.reduce((sum, line) => sum + line.onHand.value, 0),
    reservedUnits: lines.reduce((sum, line) => sum + line.reserved.value, 0),
    status: first.status,
    qcStatus: first.qcStatus,
    expiryAt: first.expiryAt.toISOString(),
    effectiveExpiry: first.effectiveExpiry.toISOString(),
    expiryState: ctx.calendar.state(first.effectiveExpiry, now),
    daysUntilExpiry: ctx.calendar.daysUntil(first.effectiveExpiry, now),
    receivedAt: first.receivedAt.toISOString(),
    locations: lines
      .filter((line) => line.onHand.isPositive())
      .map((line) => ({
        zoneId: line.zoneId,
        qrZoneCode: line.qrZoneCode,
        zoneNumber: line.zoneNumber,
        quantityUnits: line.onHand.value,
      })),
    blockedReason: policy.blockReasonFor(lines, now),
    openReturn: openReturns.get(first.lotId) ?? null,
  };
}

/**
 * Disposal worklist: every lot still holding stock that is expired or QC-rejected.
 *
 * Reads the same candidate query FEFO uses and classifies with
 * `StockRemovalPolicy`, so the list and the write path can never disagree about
 * what is removable.
 */
export async function listRemovableStock(
  ctx: UseCaseContext,
  input: { category?: RemovalCategory; search?: string } = {},
) {
  const now = ctx.clock.now();
  const policy = new StockRemovalPolicy(ctx.calendar);
  const search = input.search?.trim().toLowerCase();

  const openReturns = new Map<string, { returnNumber: string; status: string }>();
  for (const preparation of await ctx.uow.quality.listReturns({ limit: 200 })) {
    if (preparation.status === "RETURNED") continue;
    openReturns.set(preparation.lotId, { returnNumber: preparation.returnNumber, status: preparation.status });
  }

  const removable = groupByLot(await ctx.uow.stockReader.findPickCandidates({ now }))
    .filter((lines) => policy.categoryFor(lines[0], now) !== null)
    .map((lines) => toView(ctx, lines, policy, now, openReturns));

  const items = removable
    .filter((view) => (input.category ? view.category === input.category : true))
    .filter((view) =>
      search
        ? [view.lotNumber, view.materialSku, view.materialName, view.containerCode]
            .join(" ")
            .toLowerCase()
            .includes(search)
        : true,
    )
    .sort((a, b) => a.effectiveExpiry.localeCompare(b.effectiveExpiry) || a.lotNumber.localeCompare(b.lotNumber));

  return {
    items,
    // Counted before the category/search filters: both tab badges come from one
    // request, so they must describe the whole worklist, not the visible slice.
    counts: {
      EXPIRED: removable.filter((lot) => lot.category === "EXPIRED").length,
      QC_REJECTED: removable.filter((lot) => lot.category === "QC_REJECTED").length,
    },
  };
}

export type RemoveStockInput = {
  lotId: string;
  reason: string;
  /** Optional scan confirmation: the zone the operator is standing at. */
  qrValue?: string | null;
  idempotencyKey: string;
};

export type RemovalReceipt = {
  lotId: string;
  lotNumber: string;
  materialSku: string;
  category: RemovalCategory;
  removedUnits: number;
  status: string;
  transactionNumbers: string[];
};

/**
 * Takes an expired or QC-rejected lot out of inventory, in one transaction:
 *
 *   1. role check, then the lot's balances are read with `FOR UPDATE`
 *   2. `StockRemovalPolicy` decides removable / not, and builds the per-zone plan
 *   3. every zone balance is written off (version-checked) with one REMOVAL
 *      ledger row each, carrying the operator's reason
 *   4. the lot moves to REMOVED
 *   5. audit row
 *
 * All-or-nothing: a mid-flight optimistic-lock failure rolls the whole thing back,
 * so stock is never half-removed.
 */
export async function removeStock(ctx: UseCaseContext, input: RemoveStockInput): Promise<RemovalReceipt> {
  requireRole(ctx.actor, REMOVAL_ROLES);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const reason = StockRemovalPolicy.normalizeReason(input.reason);

  const claim = await ctx.uow.idempotency.begin<RemovalReceipt>({
    scope: "inventory.remove-stock",
    key: input.idempotencyKey,
    payload: { lotId: input.lotId, reason },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return claim.response;

  const now = ctx.clock.now();
  const lines = await ctx.uow.stockReader.findStockLinesByLot(input.lotId, { lock: true });
  if (!lines.length) {
    // The candidate query only returns balances above zero, so an unknown lot and
    // an already-emptied one look the same from here. Say both.
    throw new DomainError(
      "LOT_NOT_FOUND",
      "This lot has no stock on hand — it may already have been removed.",
      { lotId: input.lotId },
    );
  }

  const policy = new StockRemovalPolicy(ctx.calendar);
  const plan = policy.plan(lines, now);

  if (input.qrValue) {
    assertScannedZoneHoldsLot(input.qrValue, {
      materialSku: lines[0].materialSku,
      containerCode: lines[0].containerCode,
      zones: plan.lines.map((line) => line.qrZoneCode),
    });
  }

  const transactionNumbers: string[] = [];
  for (const line of plan.lines) {
    const result = await ctx.uow.stockWriter.writeOff({
      stockLineId: line.stockLineId,
      expectedVersion: line.expectedVersion,
      quantityUnits: line.quantityUnits,
    });
    const entry = await ctx.uow.ledger.append({
      transactionType: "REMOVAL",
      materialId: plan.materialId,
      lotId: plan.lotId,
      containerId: line.containerId,
      sourceZoneId: line.zoneId,
      quantityUnits: line.quantityUnits,
      quantityBefore: result.quantityBefore,
      quantityAfter: result.quantityAfter,
      referenceType: REFERENCE_TYPE,
      referenceId: plan.lotId,
      reason,
      performedBy: ctx.actor.id,
      // Scoped to the request key so a retry of the same removal reuses the row.
      idempotencyKey: `removal-${input.idempotencyKey}-${line.stockLineId}`,
    });
    transactionNumbers.push(entry.transactionNumber);
  }

  await ctx.uow.stockWriter.setLotStatus({ lotId: plan.lotId, status: REMOVED_LOT_STATUS });

  const receipt: RemovalReceipt = {
    lotId: plan.lotId,
    lotNumber: plan.lotNumber,
    materialSku: lines[0].materialSku,
    category: plan.category,
    removedUnits: plan.totalUnits,
    status: REMOVED_LOT_STATUS,
    transactionNumbers,
  };

  await ctx.uow.audit.record({
    action: "STOCK_REMOVED",
    entity: "Lot",
    entityId: plan.lotId,
    actor: ctx.actor,
    details: {
      category: plan.category,
      reason,
      removedUnits: plan.totalUnits,
      zones: plan.lines.map((line) => ({ zoneId: line.zoneId, quantityUnits: line.quantityUnits })),
      transactionNumbers,
      scanned: input.qrValue ?? null,
    },
  });

  await ctx.uow.idempotency.complete({
    scope: "inventory.remove-stock",
    key: input.idempotencyKey,
    response: receipt,
    resourceId: plan.lotId,
  });

  return receipt;
}

/** Removal history — what left the building, when, why, and on whose authority. */
export async function listRemovalHistory(ctx: UseCaseContext, input: { limit?: number; search?: string } = {}) {
  const entries = await ctx.uow.ledger.listRemovals({
    limit: Math.min(Math.max(input.limit ?? 50, 1), 200),
    search: input.search?.trim() || undefined,
  });

  return {
    items: entries.map((entry) => ({
      transactionNumber: entry.transactionNumber,
      materialSku: entry.materialSku,
      materialName: entry.materialName,
      displayUnit: entry.displayUnit,
      lotId: entry.lotId,
      lotNumber: entry.lotNumber,
      containerCode: entry.containerCode,
      qrZoneCode: entry.qrZoneCode,
      quantityUnits: entry.quantityUnits,
      quantityBefore: entry.quantityBefore,
      quantityAfter: entry.quantityAfter,
      reason: entry.reason,
      referenceType: entry.referenceType,
      performedBy: entry.performedBy,
      performedAt: entry.performedAt.toISOString(),
    })),
  };
}

/**
 * The scan is a "you are standing at the right stock" check, not a location
 * lookup: material, container and zone must all match a place this lot occupies.
 */
function assertScannedZoneHoldsLot(
  qrValue: string,
  lot: { materialSku: string; containerCode: string; zones: string[] },
) {
  const qr = LocationQr.parse(qrValue);
  const match = lot.zones.some((qrZoneCode) =>
    qr.matches({ materialSku: lot.materialSku, containerCode: lot.containerCode, qrZoneCode }),
  );
  if (!match) {
    throw new DomainError("WRONG_LOCATION", "The scanned location does not hold this lot.", {
      scanned: qr.payload,
      expectedZones: lot.zones,
    });
  }
}
