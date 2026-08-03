import { CountPlan } from "../../../domain/counting/entities/CountPlan";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import { LocationQr } from "../../../domain/shared/value-objects/LocationQr";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toCountPlanListItemView, toCountPlanView } from "../dto";

const COUNT_ROLES = ["WAREHOUSE_OPERATOR"] as const;

async function loadForWrite(ctx: UseCaseContext, planId: string) {
  const plan = await ctx.uow.counting.findById(planId, { lock: true });
  if (!plan) throw new DomainError("ZONE_NOT_FOUND", "Count plan was not found.", { planId });
  return plan;
}

async function reload(ctx: UseCaseContext, planId: string) {
  const plan = await ctx.uow.counting.findById(planId);
  if (!plan) throw new DomainError("ZONE_NOT_FOUND", "Count plan was not found.", { planId });
  return toCountPlanView(plan);
}

export async function listCountPlans(ctx: UseCaseContext, input?: { status?: string[]; limit?: number }) {
  const items = await ctx.uow.counting.list(input);
  return { items: items.map(toCountPlanListItemView) };
}

export async function getCountPlan(ctx: UseCaseContext, input: { planId: string }) {
  return reload(ctx, input.planId);
}

/**
 * Plans a count over a set of zones and blocks them immediately: a zone whose
 * contents are being counted must not receive, ship, or transfer, or the count is
 * worthless.
 */
export async function createCountPlan(
  ctx: UseCaseContext,
  input: {
    name: string;
    zoneIds: string[];
    scheduledAt: Date;
    varianceThresholdUnits?: number;
    idempotencyKey: string;
  },
) {
  requireRole(ctx.actor, ["SUPERVISOR"]);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const claim = await ctx.uow.idempotency.begin<{ plan: Awaited<ReturnType<typeof reload>> }>({
    scope: "counting.create-plan",
    key: input.idempotencyKey,
    payload: { name: input.name, zoneIds: input.zoneIds },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return { ...claim.response, replayed: true };

  const tasks = [];
  for (const zoneId of input.zoneIds) {
    const zone = await ctx.uow.locations.findZoneById(zoneId);
    if (!zone) throw new DomainError("ZONE_NOT_FOUND", undefined, { zoneId });
    tasks.push({
      id: ctx.ids.next(),
      zoneId,
      qrZoneCode: zone.qrZoneCode,
      containerCode: zone.containerCode,
    });
  }

  const plan = CountPlan.create({
    id: ctx.ids.next(),
    planNumber: ctx.ids.documentNumber("CNT", ctx.clock.now()),
    name: input.name,
    scheduledAt: input.scheduledAt,
    varianceThresholdUnits: input.varianceThresholdUnits,
    createdBy: ctx.actor.id,
    tasks,
  });

  await ctx.uow.counting.create(plan, { idempotencyKey: input.idempotencyKey });
  await ctx.uow.counting.setZoneBlocked({ zoneIds: plan.zoneIds(), blocked: true });
  await ctx.uow.audit.record({
    action: "COUNT_PLAN_CREATED",
    entity: "CountPlan",
    entityId: plan.id,
    actor: ctx.actor,
    details: { planNumber: plan.planNumber, zoneIds: plan.zoneIds() },
  });

  const result = { plan: await reload(ctx, plan.id) };
  await ctx.uow.idempotency.complete({
    scope: "counting.create-plan",
    key: input.idempotencyKey,
    response: result,
    resourceId: plan.id,
  });
  return { ...result, replayed: false };
}

/**
 * Counter scans the zone; the system snapshots what it believes is there. The
 * snapshot is taken now, not at planning time, so the comparison is against the
 * balance at the moment of counting.
 */
export async function startZoneCount(ctx: UseCaseContext, input: { planId: string; qrValue: string }) {
  requireRole(ctx.actor, COUNT_ROLES);

  const plan = await loadForWrite(ctx, input.planId);
  const expectedVersion = plan.version;
  const scanned = LocationQr.parse(input.qrValue);
  // The plan blocked this zone on purpose; counting is the exception that may enter it.
  const location = await ctx.uow.locations.resolveQr(scanned, { allowBlocked: true });

  const task = plan.tasks.find((item) => item.zoneId === location.zoneId);
  if (!task) {
    throw new DomainError("WRONG_LOCATION", "This zone is not part of the count plan.", {
      zoneId: location.zoneId,
      planId: plan.id,
    });
  }

  // Snapshot taken now, not at planning time, so the count is compared against the
  // balance as it stands when the counter arrives.
  const zoneLots = await ctx.uow.locations.lotsInZone(location.zoneId);
  const stockLines = await ctx.uow.stockReader.findPickCandidates({ zoneId: location.zoneId, now: ctx.clock.now() });
  const byLot = new Map(stockLines.map((line) => [line.lotId, line]));

  plan.startTask({
    taskId: task.id,
    lines: zoneLots.map((lot) => ({
      id: ctx.ids.next(),
      lotId: lot.lotId,
      lotNumber: lot.lotNumber,
      stockLineId: byLot.get(lot.lotId)?.stockLineId ?? "",
      systemUnits: lot.quantityUnits,
    })),
  });
  await ctx.uow.counting.save(plan, expectedVersion);
  await ctx.uow.scanJournal.record({
    userId: ctx.actor.id,
    context: "COUNT_SCAN_ZONE",
    qrValue: scanned.payload,
    scanResult: "SUCCESS",
    scannedLocation: scanned.payload,
  });

  return reload(ctx, plan.id);
}

export async function recordZoneCount(
  ctx: UseCaseContext,
  input: {
    planId: string;
    taskId: string;
    counts: { lotId: string; countedUnits: number; note?: string | null }[];
  },
) {
  requireRole(ctx.actor, COUNT_ROLES);

  const plan = await loadForWrite(ctx, input.planId);
  const expectedVersion = plan.version;
  plan.recordCount({ taskId: input.taskId, counts: input.counts, actorId: ctx.actor.id, now: ctx.clock.now() });
  await ctx.uow.counting.save(plan, expectedVersion);
  await ctx.uow.audit.record({
    action: "COUNT_ZONE_RECORDED",
    entity: "CountPlan",
    entityId: plan.id,
    actor: ctx.actor,
    details: { taskId: input.taskId, counts: input.counts.length },
  });

  return reload(ctx, plan.id);
}

export async function approveCountVariance(
  ctx: UseCaseContext,
  input: { planId: string; taskId: string; lineId: string },
) {
  requireRole(ctx.actor, ["SUPERVISOR"]);

  const plan = await loadForWrite(ctx, input.planId);
  const expectedVersion = plan.version;
  plan.approveVariance({ ...input, actorId: ctx.actor.id, now: ctx.clock.now() });
  await ctx.uow.counting.save(plan, expectedVersion);
  await ctx.uow.audit.record({
    action: "COUNT_VARIANCE_APPROVED",
    entity: "CountPlan",
    entityId: plan.id,
    actor: ctx.actor,
    details: { taskId: input.taskId, lineId: input.lineId },
  });

  return reload(ctx, plan.id);
}

/**
 * Turns approved variances into real stock movements: one ADJUSTMENT ledger row
 * per line, then the zones are unblocked. This is the only place in the system
 * where stock changes without a receipt, pick, or transfer behind it.
 */
export async function postCountPlan(ctx: UseCaseContext, input: { planId: string; idempotencyKey: string }) {
  requireRole(ctx.actor, ["SUPERVISOR"]);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const claim = await ctx.uow.idempotency.begin<{ plan: Awaited<ReturnType<typeof reload>>; adjustments: number }>({
    scope: "counting.post-plan",
    key: input.idempotencyKey,
    payload: { planId: input.planId },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return { ...claim.response, replayed: true };

  const plan = await loadForWrite(ctx, input.planId);
  const expectedVersion = plan.version;
  const now = ctx.clock.now();
  plan.post({ actorId: ctx.actor.id, now });

  const adjustments = plan.adjustments();
  for (const adjustment of adjustments) {
    const line = await ctx.uow.stockReader.findStockLineById(adjustment.stockLineId, { lock: true });
    if (!line) throw new DomainError("LOT_NOT_FOUND", undefined, { stockLineId: adjustment.stockLineId });

    const result =
      adjustment.varianceUnits > 0
        ? await ctx.uow.stockWriter.writeOn({
            stockLineId: adjustment.stockLineId,
            expectedVersion: line.version,
            quantityUnits: adjustment.varianceUnits,
          })
        : await ctx.uow.stockWriter.writeOff({
            stockLineId: adjustment.stockLineId,
            expectedVersion: line.version,
            quantityUnits: -adjustment.varianceUnits,
          });

    await ctx.uow.ledger.append({
      transactionType: "ADJUSTMENT",
      materialId: line.materialId,
      lotId: adjustment.lotId,
      containerId: line.containerId,
      sourceZoneId: adjustment.varianceUnits < 0 ? adjustment.zoneId : null,
      destinationZoneId: adjustment.varianceUnits > 0 ? adjustment.zoneId : null,
      quantityUnits: Math.abs(adjustment.varianceUnits),
      quantityBefore: result.quantityBefore,
      quantityAfter: result.quantityAfter,
      referenceType: "COUNT_PLAN",
      referenceId: plan.id,
      reason: adjustment.note ?? `Cycle count ${plan.planNumber}`,
      performedBy: ctx.actor.id,
      idempotencyKey: `count-${plan.id}-${adjustment.stockLineId}`,
    });
  }

  await ctx.uow.counting.save(plan, expectedVersion);
  await ctx.uow.counting.setZoneBlocked({ zoneIds: plan.zoneIds(), blocked: false });
  await ctx.uow.audit.record({
    action: "COUNT_PLAN_POSTED",
    entity: "CountPlan",
    entityId: plan.id,
    actor: ctx.actor,
    details: { adjustments: adjustments.length, planNumber: plan.planNumber },
  });

  const result = { plan: await reload(ctx, plan.id), adjustments: adjustments.length };
  await ctx.uow.idempotency.complete({
    scope: "counting.post-plan",
    key: input.idempotencyKey,
    response: result,
    resourceId: plan.id,
  });
  return { ...result, replayed: false };
}

export async function cancelCountPlan(ctx: UseCaseContext, input: { planId: string; reason?: string }) {
  requireRole(ctx.actor, ["SUPERVISOR"]);

  const plan = await loadForWrite(ctx, input.planId);
  const expectedVersion = plan.version;
  plan.cancel(ctx.clock.now());
  await ctx.uow.counting.save(plan, expectedVersion);
  await ctx.uow.counting.setZoneBlocked({ zoneIds: plan.zoneIds(), blocked: false });
  await ctx.uow.audit.record({
    action: "COUNT_PLAN_CANCELLED",
    entity: "CountPlan",
    entityId: plan.id,
    actor: ctx.actor,
    details: { reason: input.reason ?? null },
  });

  return reload(ctx, plan.id);
}
