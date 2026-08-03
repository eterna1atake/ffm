import { QualityOrder, type QualityDecision } from "../../../domain/quality/entities/QualityOrder";
import { ReturnPreparation } from "../../../domain/quality/entities/ReturnPreparation";
import {
  assertResultSetComplete,
  type InspectionResultInput,
} from "../../../domain/quality/value-objects/InspectionResult";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import type { QualityOrderView } from "../ports/IQualityRepository";
import {
  assertLotHasStock,
  assertNoPickReservation,
  loadOrderForWrite,
  persistResults,
  reload,
} from "./InspectQualityOrder";

const QC_ROLES = ["QC_INSPECTOR"] as const;

export type FinalizeInput = {
  orderId: string;
  results?: InspectionResultInput[];
  version?: number;
  failureCategory?: string;
  failureReason?: string;
  resultNote?: string;
  inspectedUnits?: number;
  passedUnits?: number;
  rejectedUnits?: number;
};

/**
 * The one place a QC verdict is written. Inside a single transaction it:
 *
 *   1. re-checks the gates (stock on hand, no pick reservation, expiry for PASS)
 *   2. validates the recorded results against the template
 *   3. moves the QC order to its terminal state
 *   4. rewrites the lot's inventory disposition — this is what makes stock FEFO ready
 *   5. writes off rejected units on a partial pass, so passed and rejected units
 *      never share one pickable balance
 *   6. raises the return preparation for whatever was rejected
 *
 * Re-entrant: a second call on a terminal order returns the existing state instead
 * of failing, so a double-tapped Pass button is harmless.
 */
async function finalize(ctx: UseCaseContext, decision: QualityDecision, input: FinalizeInput) {
  requireRole(ctx.actor, QC_ROLES, "INSPECTOR_PERMISSION_REQUIRED");

  const view = await loadOrderForWrite(ctx, input.orderId);
  if (["PASSED", "FAILED", "CANCELLED"].includes(view.order.status)) {
    return { order: await reload(ctx, input.orderId), replayed: true };
  }

  const now = ctx.clock.now();
  const order = QualityOrder.rehydrate(view.order);
  order.assertVersion(input.version);
  order.assertInspecting();

  assertLotHasStock(view);
  assertNoPickReservation(view);
  if (decision === "PASS" && !ctx.calendar.isPickable(view.lot.expiryAt, now)) {
    throw new DomainError("EXPIRED_LOT_CANNOT_PASS", undefined, {
      lotId: view.lot.id,
      expiryAt: view.lot.expiryAt.toISOString(),
    });
  }

  await persistResults(ctx, view, input.results);
  const merged = mergeResults(view, input.results);
  assertResultSetComplete({
    tests: view.template.tests,
    results: merged,
    attachmentCount: view.attachmentCount,
    // A negative verdict is allowed — indeed expected — to carry failed tests.
    allowFailures: decision !== "PASS",
  });

  const quantities = QualityOrder.splitQuantities(decision, view.lot.onHandUnits, {
    inspectedUnits: input.inspectedUnits,
    passedUnits: input.passedUnits,
    rejectedUnits: input.rejectedUnits,
  });

  order.finalize({
    decision,
    quantities,
    actorId: ctx.actor.id,
    now,
    failureCategory: input.failureCategory,
    failureReason: input.failureReason,
    resultNote: input.resultNote,
  });
  await ctx.uow.quality.save(order, view.order.version);

  const outcome = order.lotOutcome();
  await ctx.uow.stockWriter.setLotStatus({
    lotId: view.lot.id,
    status: outcome.status,
    qcStatus: outcome.qcStatus,
    qcCompletedAt: now,
    expectedVersion: view.lot.version,
  });

  if (decision === "PARTIAL_PASS" && quantities.rejectedUnits > 0) {
    await writeOffRejected(ctx, view, quantities.rejectedUnits, order.id, now);
  } else if (decision === "PASS") {
    // Status-only movement: quantity is unchanged, but the release must be on the ledger.
    const line = primaryLine(view);
    await ctx.uow.ledger.append({
      transactionType: "QC_RELEASE",
      materialId: view.material.id,
      lotId: view.lot.id,
      containerId: line.containerId,
      destinationZoneId: line.zoneId,
      quantityUnits: quantities.passedUnits,
      quantityBefore: view.lot.onHandUnits,
      quantityAfter: view.lot.onHandUnits,
      referenceType: "QUALITY_ORDER",
      referenceId: order.id,
      reason: "QC passed",
      performedBy: ctx.actor.id,
      idempotencyKey: `qc-release-${order.id}`,
    });
  }

  if (quantities.rejectedUnits > 0) {
    await ensureReturnPreparation(ctx, view, order.id, quantities.rejectedUnits, {
      failureCategory: input.failureCategory ?? "QC Rejection",
      failureReason: input.failureReason ?? input.resultNote ?? "Rejected during inspection.",
    });
  }

  await ctx.uow.audit.record({
    action: "QC_RESULT_CONFIRMED",
    entity: "QualityOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: {
      decision,
      statusBefore: view.order.status,
      statusAfter: order.status,
      lotStatusBefore: view.lot.status,
      lotStatusAfter: outcome.status,
      ...quantities,
    },
  });

  return { order: await reload(ctx, order.id), replayed: false };
}

export const passQualityOrder = (ctx: UseCaseContext, input: FinalizeInput) => finalize(ctx, "PASS", input);

export const partialPassQualityOrder = (ctx: UseCaseContext, input: FinalizeInput) =>
  finalize(ctx, "PARTIAL_PASS", input);

export const failQualityOrder = (ctx: UseCaseContext, input: FinalizeInput) => finalize(ctx, "REJECT", input);

export async function requestQualityRetest(
  ctx: UseCaseContext,
  input: { orderId: string; reason: string; dueAt: Date; assignedTo?: string; version?: number },
) {
  requireRole(ctx.actor, QC_ROLES, "INSPECTOR_PERMISSION_REQUIRED");

  const view = await loadOrderForWrite(ctx, input.orderId);
  const order = QualityOrder.rehydrate(view.order);
  order.assertVersion(input.version);
  order.requestRetest({
    reason: input.reason,
    dueAt: input.dueAt,
    assignedTo: input.assignedTo,
    now: ctx.clock.now(),
  });

  await ctx.uow.quality.save(order, view.order.version);
  const outcome = order.lotOutcome();
  await ctx.uow.stockWriter.setLotStatus({
    lotId: view.lot.id,
    status: outcome.status,
    qcStatus: outcome.qcStatus,
    expectedVersion: view.lot.version,
  });
  await ctx.uow.audit.record({
    action: "QC_RETEST_REQUESTED",
    entity: "QualityOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { reason: input.reason, dueAt: input.dueAt.toISOString() },
  });

  return reload(ctx, order.id);
}

export async function cancelQualityOrder(
  ctx: UseCaseContext,
  input: { orderId: string; reason: string; version?: number },
) {
  requireRole(ctx.actor, QC_ROLES, "INSPECTOR_PERMISSION_REQUIRED");

  const view = await loadOrderForWrite(ctx, input.orderId);
  const order = QualityOrder.rehydrate(view.order);
  order.assertVersion(input.version);
  order.cancel({ reason: input.reason, actorId: ctx.actor.id, now: ctx.clock.now() });

  await ctx.uow.quality.save(order, view.order.version);
  // Back to PENDING_QC: the lot still needs an inspection, just not this one.
  await ctx.uow.stockWriter.setLotStatus({
    lotId: view.lot.id,
    status: "PENDING_QC",
    qcStatus: "PENDING",
    expectedVersion: view.lot.version,
  });
  await ctx.uow.audit.record({
    action: "QC_CANCELLED",
    entity: "QualityOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { reason: input.reason, statusBefore: view.order.status },
  });

  return reload(ctx, order.id);
}

/**
 * Supervisor correction of a wrong verdict. The lot is quarantined again; units
 * already written off by a partial pass are not restored — use a cycle count
 * adjustment for that, so the correction stays on the ledger.
 */
export async function reopenQualityOrder(ctx: UseCaseContext, input: { orderId: string; reason: string }) {
  requireRole(ctx.actor, ["SUPERVISOR"]);

  const view = await loadOrderForWrite(ctx, input.orderId);
  assertNoPickReservation(view);

  const order = QualityOrder.rehydrate(view.order);
  order.reopen({ reason: input.reason });

  await ctx.uow.quality.save(order, view.order.version);
  await ctx.uow.stockWriter.setLotStatus({
    lotId: view.lot.id,
    status: "PENDING_QC",
    qcStatus: "PENDING",
    qcCompletedAt: null,
    expectedVersion: view.lot.version,
  });
  await ctx.uow.audit.record({
    action: "QC_REOPENED",
    entity: "QualityOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { reason: input.reason, statusBefore: view.order.status, statusAfter: order.status },
  });

  return reload(ctx, order.id);
}

function mergeResults(view: QualityOrderView, incoming?: InspectionResultInput[]) {
  const merged = new Map<string, InspectionResultInput>();
  for (const result of view.results) merged.set(result.testDefinitionId, result);
  for (const result of incoming ?? []) merged.set(result.testDefinitionId, result);
  return [...merged.values()];
}

function primaryLine(view: QualityOrderView) {
  const line = [...view.lot.stockLines].sort((a, b) => b.quantityUnits - a.quantityUnits)[0];
  if (!line) throw new DomainError("INSUFFICIENT_STOCK", "The QC lot has no stock line.", { lotId: view.lot.id });
  return line;
}

/** Removes rejected units zone by zone, largest balance first, one ledger row each. */
async function writeOffRejected(
  ctx: UseCaseContext,
  view: QualityOrderView,
  rejectedUnits: number,
  orderId: string,
  now: Date,
) {
  let remaining = rejectedUnits;
  const lines = [...view.lot.stockLines].sort((a, b) => b.quantityUnits - a.quantityUnits);

  for (const line of lines) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, line.quantityUnits - line.reservedUnits);
    if (take <= 0) continue;

    const result = await ctx.uow.stockWriter.writeOff({
      stockLineId: line.stockLineId,
      expectedVersion: line.version,
      quantityUnits: take,
    });
    await ctx.uow.ledger.append({
      transactionType: "QC_REJECT",
      materialId: view.material.id,
      lotId: view.lot.id,
      containerId: line.containerId,
      sourceZoneId: line.zoneId,
      quantityUnits: take,
      quantityBefore: result.quantityBefore,
      quantityAfter: result.quantityAfter,
      referenceType: "QUALITY_ORDER",
      referenceId: orderId,
      reason: "QC rejected quantity removed from pickable balance",
      performedBy: ctx.actor.id,
      idempotencyKey: `qc-reject-${orderId}-${line.stockLineId}`,
    });
    remaining -= take;
  }

  if (remaining > 0) {
    throw new DomainError("INSUFFICIENT_STOCK", "Rejected quantity exceeds the unreserved balance on hand.", {
      lotId: view.lot.id,
      shortfall: remaining,
      now: now.toISOString(),
    });
  }
}

async function ensureReturnPreparation(
  ctx: UseCaseContext,
  view: QualityOrderView,
  orderId: string,
  rejectedUnits: number,
  failure: { failureCategory: string; failureReason: string },
) {
  const existing = await ctx.uow.quality.findReturnByQualityOrderId(orderId);
  if (existing) return;

  const preparation = ReturnPreparation.create({
    id: ctx.ids.next(),
    returnNumber: ctx.ids.documentNumber("RET", ctx.clock.now()),
    qualityOrderId: orderId,
    supplierId: view.order.supplierId,
    materialId: view.material.id,
    lotId: view.lot.id,
    quantityUnits: rejectedUnits,
    unit: view.material.displayUnit,
    failureCategory: failure.failureCategory,
    failureReason: failure.failureReason,
  });

  await ctx.uow.quality.createReturn(preparation, { idempotencyKey: `return-${orderId}` });
  await ctx.uow.audit.record({
    action: "RETURN_PREPARATION_CREATED",
    entity: "ReturnPreparation",
    entityId: preparation.id,
    actor: ctx.actor,
    details: { qualityOrderId: orderId, quantityUnits: rejectedUnits, ...failure },
  });
}
