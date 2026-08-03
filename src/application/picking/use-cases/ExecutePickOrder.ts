import { FefoAllocator } from "../../../domain/inventory/services/FefoAllocator";
import { FefoEligibility } from "../../../domain/inventory/services/FefoEligibility";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import { LocationQr } from "../../../domain/shared/value-objects/LocationQr";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import { confirmBatchMaterialIssue } from "../../production/use-cases/ManageProductionBatch";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { applyPlanToOrder, loadForWrite, releaseOpenReservations, reload } from "./PlanPickOrder";

const PICK_ROLES = ["WAREHOUSE_OPERATOR"] as const;

/**
 * Turns the plan into real holds on stock.
 *
 * FEFO is re-run under row locks first: if the answer changed since planning
 * (someone else picked, QC failed a lot, a lot expired) the stored plan is
 * rewritten and the caller gets FEFO_PLAN_STALE instead of a reservation against
 * stale numbers.
 */
export async function reservePickOrder(ctx: UseCaseContext, input: { pickOrderId: string }) {
  requireRole(ctx.actor, PICK_ROLES);

  const order = await loadForWrite(ctx, input.pickOrderId);
  if (order.status === "RESERVED") return reload(ctx, order.id);

  const expectedVersion = order.version;
  const now = ctx.clock.now();
  const candidates = await ctx.uow.stockReader.findPickCandidates({
    materialId: order.materialId,
    now,
    lock: true,
  });
  const fefo = new FefoAllocator(new FefoEligibility(ctx.calendar));
  const current = fefo.allocate({
    candidates,
    materialId: order.materialId,
    requestedUnits: Math.max(order.outstandingUnits(), 1),
    now,
  });

  const stored = {
    materialId: order.materialId,
    requestedUnits: order.requestedUnits,
    allocatedUnits: order.snapshot().allocatedUnits,
    shortageUnits: order.shortageUnits,
    lines: order
      .snapshot()
      .allocations.filter((line) => !["PICKED", "SHORT_PICKED", "CANCELLED"].includes(line.status))
      .map((line) => ({ ...line })),
  };

  if (!FefoAllocator.planMatches(stored, current)) {
    applyPlanToOrder(ctx, order, current, candidates);
    await ctx.uow.picking.save(order, expectedVersion);
    throw new DomainError("FEFO_PLAN_STALE", "Stock availability changed. The FEFO plan has been recalculated.", {
      pickOrderId: order.id,
      shortageUnits: current.shortageUnits,
    });
  }
  if (current.shortageUnits > 0) {
    throw new DomainError(
      "INSUFFICIENT_STOCK",
      `Only ${current.allocatedUnits} ${order.displayUnit} of QC-approved stock are available.`,
      { pickOrderId: order.id, shortageUnits: current.shortageUnits },
    );
  }

  const byLine = new Map(candidates.map((lot) => [lot.stockLineId, lot]));
  for (const line of stored.lines) {
    const lot = byLine.get(line.stockLineId);
    if (!lot) throw new DomainError("FEFO_PLAN_STALE", "The planned stock line disappeared.", { line });
    await ctx.uow.stockWriter.reserve({
      stockLineId: line.stockLineId,
      expectedVersion: lot.version,
      quantityUnits: line.plannedUnits,
    });
  }

  order.markReserved();
  await ctx.uow.picking.save(order, expectedVersion);
  await ctx.uow.audit.record({
    action: "PICK_RESERVED",
    entity: "PickOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { lines: stored.lines.length, reservedUnits: current.allocatedUnits },
  });

  return reload(ctx, order.id);
}

export async function startPickExecution(ctx: UseCaseContext, input: { pickOrderId: string }) {
  requireRole(ctx.actor, PICK_ROLES);

  const order = await loadForWrite(ctx, input.pickOrderId);
  const expectedVersion = order.version;
  order.start(ctx.clock.now());
  await ctx.uow.picking.save(order, expectedVersion);
  await ctx.uow.audit.record({
    action: "PICK_STARTED",
    entity: "PickOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { currentAllocationId: order.currentAllocation()?.id ?? null },
  });

  return reload(ctx, order.id);
}

/**
 * Scanning the zone of the current allocation. Before accepting the scan the lot
 * is re-checked for eligibility — an expired or QC-failed lot must not be picked
 * even though it was planned minutes ago.
 */
export async function verifyPickLocation(
  ctx: UseCaseContext,
  input: { pickOrderId: string; allocationId: string; qrValue: string },
) {
  requireRole(ctx.actor, PICK_ROLES);

  const order = await loadForWrite(ctx, input.pickOrderId);
  const expectedVersion = order.version;
  await assertAllocationStillPickable(ctx, order, input.allocationId);

  try {
    const scanned = LocationQr.parse(input.qrValue);
    order.verifyLocation(input.allocationId, scanned);
    await ctx.uow.picking.save(order, expectedVersion);
    await ctx.uow.scanJournal.record({
      userId: ctx.actor.id,
      context: "PICK_VERIFY_LOCATION",
      qrValue: scanned.payload,
      scanResult: "SUCCESS",
      scannedLocation: scanned.payload,
    });
    return reload(ctx, order.id);
  } catch (error) {
    await ctx.uow.scanJournal.record({
      userId: ctx.actor.id,
      context: "PICK_VERIFY_LOCATION",
      qrValue: String(input.qrValue ?? ""),
      scanResult: "FAILED",
      errorCode: DomainError.is(error) ? error.code : "INTERNAL_ERROR",
    });
    throw error;
  }
}

export async function verifyPickLot(
  ctx: UseCaseContext,
  input: { pickOrderId: string; allocationId: string; lotNumber: string },
) {
  requireRole(ctx.actor, PICK_ROLES);

  const order = await loadForWrite(ctx, input.pickOrderId);
  const expectedVersion = order.version;
  await assertAllocationStillPickable(ctx, order, input.allocationId);

  order.verifyLot(input.allocationId, input.lotNumber);
  await ctx.uow.picking.save(order, expectedVersion);
  return reload(ctx, order.id);
}

/**
 * The physical pick. Issues the confirmed units (reserved → gone), releases any
 * short-picked remainder, and writes the ISSUE ledger row. Idempotent per
 * allocation so a flaky scanner cannot double-issue.
 */
export async function confirmPickAllocation(
  ctx: UseCaseContext,
  input: {
    pickOrderId: string;
    allocationId: string;
    actualUnits: number;
    shortPickReason?: string | null;
    idempotencyKey: string;
  },
) {
  requireRole(ctx.actor, PICK_ROLES);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const claim = await ctx.uow.idempotency.begin<{ pick: Awaited<ReturnType<typeof reload>> }>({
    scope: "picking.confirm-allocation",
    key: input.idempotencyKey,
    payload: {
      pickOrderId: input.pickOrderId,
      allocationId: input.allocationId,
      actualUnits: input.actualUnits,
    },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return { ...claim.response, replayed: true };

  const order = await loadForWrite(ctx, input.pickOrderId);
  const expectedVersion = order.version;
  const now = ctx.clock.now();

  await assertAllocationStillPickable(ctx, order, input.allocationId);
  const planned = order.allocation(input.allocationId);
  const stockLine = await ctx.uow.stockReader.findStockLineById(planned.stockLineId, { lock: true });
  if (!stockLine) throw new DomainError("LOT_NOT_FOUND", undefined, { stockLineId: planned.stockLineId });

  const outcome = order.confirmAllocation({
    allocationId: input.allocationId,
    actualUnits: input.actualUnits,
    reason: input.shortPickReason,
    now,
  });

  const issued = await ctx.uow.stockWriter.issue({
    stockLineId: planned.stockLineId,
    expectedVersion: stockLine.version,
    quantityUnits: outcome.allocation.pickedUnits,
  });
  await ctx.uow.ledger.append({
    transactionType: "ISSUE",
    materialId: order.materialId,
    lotId: planned.lotId,
    containerId: planned.containerId,
    sourceZoneId: planned.zoneId,
    quantityUnits: outcome.allocation.pickedUnits,
    quantityBefore: issued.quantityBefore,
    quantityAfter: issued.quantityAfter,
    referenceType: "PICK_ORDER",
    referenceId: order.id,
    reason: outcome.allocation.shortPickReason,
    performedBy: ctx.actor.id,
    idempotencyKey: `pick-${order.id}-${input.allocationId}`,
  });

  // A short pick leaves reserved units nobody is coming back for.
  if (outcome.released > 0) {
    await ctx.uow.stockWriter.release({
      stockLineId: planned.stockLineId,
      expectedVersion: issued.version,
      quantityUnits: outcome.released,
    });
  }

  await ctx.uow.picking.save(order, expectedVersion);

  // A pick raised by a production batch feeds its result straight back, which is
  // what gives the batch its lot-level traceability. No-op for ad-hoc picks.
  if (order.isClosed) await confirmBatchMaterialIssue(ctx, { pickOrderId: order.id });

  await ctx.uow.audit.record({
    action: "PICK_ALLOCATION_CONFIRMED",
    entity: "PickOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: {
      allocationId: input.allocationId,
      lotNumber: planned.lotNumber,
      plannedUnits: planned.plannedUnits,
      pickedUnits: outcome.allocation.pickedUnits,
      releasedUnits: outcome.released,
      orderStatus: order.status,
    },
  });

  const result = { pick: await reload(ctx, order.id) };
  await ctx.uow.idempotency.complete({
    scope: "picking.confirm-allocation",
    key: input.idempotencyKey,
    response: result,
    resourceId: order.id,
  });
  return { ...result, replayed: false };
}

export async function cancelPickOrder(ctx: UseCaseContext, input: { pickOrderId: string; reason?: string }) {
  requireRole(ctx.actor, PICK_ROLES);

  const order = await loadForWrite(ctx, input.pickOrderId);
  if (order.status === "CANCELLED") return reload(ctx, order.id);

  const expectedVersion = order.version;
  await releaseOpenReservations(ctx, order);
  order.cancel({ reason: input.reason, now: ctx.clock.now() });
  await ctx.uow.picking.save(order, expectedVersion);
  await ctx.uow.audit.record({
    action: "PICK_CANCELLED",
    entity: "PickOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { reason: input.reason ?? null, pickedUnits: order.pickedUnits },
  });

  return reload(ctx, order.id);
}

/**
 * Guard applied before every execution step: the lot behind the current
 * allocation must still be FEFO-eligible. If it is not, the reservation is
 * released, the plan is rewritten, and the picker is told to look again.
 */
async function assertAllocationStillPickable(
  ctx: UseCaseContext,
  order: Awaited<ReturnType<typeof loadForWrite>>,
  allocationId: string,
) {
  const line = order.allocation(allocationId);
  const now = ctx.clock.now();
  const stockLine = await ctx.uow.stockReader.findStockLineById(line.stockLineId);
  const eligibility = new FefoEligibility(ctx.calendar);

  if (stockLine && eligibility.isEligibleForExecution(stockLine, now)) return;

  const expectedVersion = order.version;
  await releaseOpenReservations(ctx, order);
  const candidates = await ctx.uow.stockReader.findPickCandidates({
    materialId: order.materialId,
    now,
    lock: true,
  });
  const plan = new FefoAllocator(eligibility).allocate({
    candidates,
    materialId: order.materialId,
    requestedUnits: Math.max(order.outstandingUnits(), 1),
    now,
  });
  applyPlanToOrder(ctx, order, plan, candidates);
  await ctx.uow.picking.save(order, expectedVersion);

  throw new DomainError(
    stockLine ? "LOT_EXPIRED" : "LOT_NOT_FOUND",
    "This lot is no longer available for picking. The FEFO plan has been recalculated.",
    {
      pickOrderId: order.id,
      allocationId,
      lotNumber: line.lotNumber,
      reason: stockLine ? eligibility.reasonFor(stockLine, now) : "STOCK_LINE_MISSING",
    },
  );
}
