import { DomainError } from "../../../domain/shared/errors/DomainError";
import { QualityOrder } from "../../../domain/quality/entities/QualityOrder";
import {
  assertResultSetComplete,
  type InspectionResultInput,
} from "../../../domain/quality/value-objects/InspectionResult";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toQualityOrderView } from "../dto";
import type { QualityOrderView } from "../ports/IQualityRepository";

const QC_ROLES = ["QC_INSPECTOR"] as const;

export async function loadOrderForWrite(ctx: UseCaseContext, orderId: string): Promise<QualityOrderView> {
  const view = await ctx.uow.quality.findViewById(orderId, { lock: true });
  if (!view) throw new DomainError("QC_ORDER_NOT_FOUND", undefined, { orderId });
  return view;
}

export async function assignQualityOrder(
  ctx: UseCaseContext,
  input: { orderId: string; assignedTo: string; version?: number },
) {
  requireRole(ctx.actor, QC_ROLES, "INSPECTOR_PERMISSION_REQUIRED");

  const view = await loadOrderForWrite(ctx, input.orderId);
  const order = QualityOrder.rehydrate(view.order);
  order.assertVersion(input.version);
  order.assign(input.assignedTo);

  await ctx.uow.quality.save(order, view.order.version);
  await ctx.uow.audit.record({
    action: "QC_ASSIGNED",
    entity: "QualityOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { assignedTo: input.assignedTo },
  });

  return reload(ctx, order.id);
}

/**
 * Opens the inspection. The lot must still have stock on hand and must not be
 * mid-pick — a lot under reservation cannot change QC state.
 */
export async function startInspection(
  ctx: UseCaseContext,
  input: { orderId: string; assignedTo?: string; confirmedLotNumber?: string; version?: number },
) {
  requireRole(ctx.actor, QC_ROLES, "INSPECTOR_PERMISSION_REQUIRED");

  const view = await loadOrderForWrite(ctx, input.orderId);
  assertLotHasStock(view);
  assertNoPickReservation(view);

  const order = QualityOrder.rehydrate(view.order);
  order.assertVersion(input.version);
  order.start({
    actorId: ctx.actor.id,
    assignedTo: input.assignedTo,
    confirmedLotNumber: input.confirmedLotNumber,
    lotNumber: view.lot.lotNumber,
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
    action: "QC_INSPECTION_STARTED",
    entity: "QualityOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: {
      statusBefore: view.order.status,
      statusAfter: order.status,
      confirmedLotNumber: order.snapshot().confirmedLotNumber,
    },
  });

  return reload(ctx, order.id);
}

export async function saveInspectionResults(
  ctx: UseCaseContext,
  input: {
    orderId: string;
    results: InspectionResultInput[];
    attachments?: { fileName: string; fileType: string; fileSize: number; storageKey: string; testResultId?: string }[];
    version?: number;
  },
) {
  requireRole(ctx.actor, QC_ROLES, "INSPECTOR_PERMISSION_REQUIRED");

  const view = await loadOrderForWrite(ctx, input.orderId);
  const order = QualityOrder.rehydrate(view.order);
  order.assertVersion(input.version);
  order.assertInspecting();

  await persistResults(ctx, view, input.results);
  if (input.attachments?.length) {
    await ctx.uow.quality.addAttachments({
      qualityOrderId: order.id,
      uploadedBy: ctx.actor.id,
      files: input.attachments,
    });
  }

  // Bumps the version so a second tab editing the same order gets a 409.
  await ctx.uow.quality.save(order, view.order.version);
  await ctx.uow.audit.record({
    action: "QC_RESULTS_SAVED",
    entity: "QualityOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { count: input.results.length, attachments: input.attachments?.length ?? 0 },
  });

  return reload(ctx, order.id);
}

/** Dry run of the pass gate: tells the UI whether Pass is allowed, without writing. */
export async function validateQualityOrder(ctx: UseCaseContext, input: { orderId: string }) {
  const view = await ctx.uow.quality.findViewById(input.orderId);
  if (!view) throw new DomainError("QC_ORDER_NOT_FOUND", undefined, { orderId: input.orderId });

  const blockers: { code: string; message: string }[] = [];
  const record = (error: unknown) => {
    if (!DomainError.is(error)) throw error;
    blockers.push({ code: error.code, message: error.message });
  };

  try {
    assertResultSetComplete({
      tests: view.template.tests,
      results: view.results,
      attachmentCount: view.attachmentCount,
      allowFailures: false,
    });
  } catch (error) {
    record(error);
  }
  try {
    assertLotHasStock(view);
  } catch (error) {
    record(error);
  }
  try {
    assertNoPickReservation(view);
  } catch (error) {
    record(error);
  }
  if (!ctx.calendar.isPickable(view.lot.expiryAt, ctx.clock.now())) {
    blockers.push({ code: "EXPIRED_LOT_CANNOT_PASS", message: "Expired stock cannot pass QC or become FEFO ready." });
  }

  return {
    valid: blockers.length === 0,
    canPass: blockers.length === 0,
    blockers,
    order: toQualityOrderView(view, ctx.calendar, ctx.clock.now()),
  };
}

export async function persistResults(ctx: UseCaseContext, view: QualityOrderView, results?: InspectionResultInput[]) {
  if (!results?.length) return;
  const known = new Set(view.template.tests.map((test) => test.id));
  for (const result of results) {
    if (!known.has(result.testDefinitionId)) {
      throw new DomainError("RESULT_INVALID", "The selected test does not belong to this template.", {
        testDefinitionId: result.testDefinitionId,
      });
    }
  }
  // Value-level validation happens in assertResultSetComplete before any verdict;
  // saving a draft result that is out of spec is allowed on purpose.
  await ctx.uow.quality.upsertResults({
    qualityOrderId: view.order.id,
    results,
    testedBy: ctx.actor.id,
    testedAt: ctx.clock.now(),
  });
}

export function assertLotHasStock(view: QualityOrderView) {
  if (view.lot.onHandUnits <= 0) {
    throw new DomainError("INSUFFICIENT_STOCK", "The QC lot no longer has on-hand inventory.", { lotId: view.lot.id });
  }
}

export function assertNoPickReservation(view: QualityOrderView) {
  if (view.lot.reservedUnits > 0) {
    throw new DomainError("ACTIVE_PICK_RESERVATION_CONFLICT", undefined, {
      lotId: view.lot.id,
      reservedUnits: view.lot.reservedUnits,
    });
  }
}

export async function reload(ctx: UseCaseContext, orderId: string) {
  const fresh = await ctx.uow.quality.findViewById(orderId);
  if (!fresh) throw new DomainError("QC_ORDER_NOT_FOUND", undefined, { orderId });
  return toQualityOrderView(fresh, ctx.calendar, ctx.clock.now());
}
