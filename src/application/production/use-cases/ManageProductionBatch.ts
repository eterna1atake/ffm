import { BomExplosion } from "../../../domain/production/services/BomExplosion";
import { ProductionBatch } from "../../../domain/production/entities/ProductionBatch";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { createPickOrder } from "../../picking/use-cases/PlanPickOrder";
import { toBatchListItemView, toBatchView, toTraceabilityView } from "../dto";

async function loadForWrite(ctx: UseCaseContext, batchId: string) {
  const batch = await ctx.uow.production.findById(batchId, { lock: true });
  if (!batch) throw new DomainError("MATERIAL_NOT_FOUND", "Production batch was not found.", { batchId });
  return batch;
}

async function reload(ctx: UseCaseContext, batchId: string) {
  const batch = await ctx.uow.production.findById(batchId);
  if (!batch) throw new DomainError("MATERIAL_NOT_FOUND", "Production batch was not found.", { batchId });
  return toBatchView(batch);
}

export async function listProductionBatches(ctx: UseCaseContext, input?: { status?: string[]; limit?: number }) {
  const items = await ctx.uow.production.list(input);
  return { items: items.map(toBatchListItemView) };
}

export async function getProductionBatch(ctx: UseCaseContext, input: { batchId: string }) {
  return reload(ctx, input.batchId);
}

/**
 * Supervisor plans a batch. The BOM is exploded at creation time so the required
 * quantities are frozen against the planned output — later edits to the recipe do
 * not silently change what this batch consumed.
 */
export async function createProductionBatch(
  ctx: UseCaseContext,
  input: {
    productSku: string;
    productName: string;
    plannedUnits: number;
    scheduledAt: Date;
    note?: string | null;
    bom: { materialId: string; unitsPerProducedUnit: number }[];
    idempotencyKey: string;
  },
) {
  requireRole(ctx.actor, ["SUPERVISOR"]);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const claim = await ctx.uow.idempotency.begin<{ batch: Awaited<ReturnType<typeof reload>> }>({
    scope: "production.create-batch",
    key: input.idempotencyKey,
    payload: { productSku: input.productSku, plannedUnits: input.plannedUnits, bom: input.bom },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return { ...claim.response, replayed: true };

  for (const line of input.bom) {
    const material = await ctx.uow.materials.findById(line.materialId);
    if (!material) throw new DomainError("MATERIAL_NOT_FOUND", undefined, { materialId: line.materialId });
  }

  const exploded = BomExplosion.explode({ plannedUnits: input.plannedUnits, lines: input.bom });
  const batch = ProductionBatch.create({
    id: ctx.ids.next(),
    batchNumber: ctx.ids.documentNumber("BATCH", ctx.clock.now()),
    productSku: input.productSku,
    productName: input.productName,
    plannedUnits: input.plannedUnits,
    scheduledAt: input.scheduledAt,
    note: input.note,
    createdBy: ctx.actor.id,
    bomLines: exploded.map((line) => ({ id: ctx.ids.next(), ...line })),
  });

  await ctx.uow.production.create(batch, { idempotencyKey: input.idempotencyKey });
  await ctx.uow.audit.record({
    action: "PRODUCTION_BATCH_CREATED",
    entity: "ProductionBatch",
    entityId: batch.id,
    actor: ctx.actor,
    details: { batchNumber: batch.batchNumber, plannedUnits: input.plannedUnits, bomLines: exploded.length },
  });

  const result = { batch: await reload(ctx, batch.id) };
  await ctx.uow.idempotency.complete({
    scope: "production.create-batch",
    key: input.idempotencyKey,
    response: result,
    resourceId: batch.id,
  });
  return { ...result, replayed: false };
}

/**
 * Explodes the BOM into real pick orders — one per material — and links each back
 * to its material issue. Materials with no FEFO-ready stock are reported instead
 * of aborting the whole batch, so the line can start on what is available.
 */
export async function issueMaterialsForBatch(ctx: UseCaseContext, input: { batchId: string }) {
  requireRole(ctx.actor, ["SUPERVISOR"]);

  const batch = await loadForWrite(ctx, input.batchId);
  const expectedVersion = batch.version;
  batch.requestMaterials({ idFor: () => ctx.ids.next() });
  await ctx.uow.production.save(batch, expectedVersion);

  const created: { materialId: string; pickOrderId: string; pickNumber: string }[] = [];
  const failed: { materialId: string; code: string; message: string }[] = [];

  for (const issue of batch.snapshot().issues) {
    if (issue.pickOrderId) continue;
    try {
      const result = await createPickOrder(ctx, {
        materialId: issue.materialId,
        requestedUnits: issue.requiredUnits,
        note: `Batch ${batch.batchNumber}`,
        idempotencyKey: `batch-${batch.id}-issue-${issue.id}`,
      });
      await ctx.uow.production.linkPickOrder({ materialIssueId: issue.id, pickOrderId: result.pick.id });
      created.push({
        materialId: issue.materialId,
        pickOrderId: result.pick.id,
        pickNumber: result.pick.pickNumber,
      });
    } catch (error) {
      if (!DomainError.is(error)) throw error;
      failed.push({ materialId: issue.materialId, code: error.code, message: error.message });
    }
  }

  const withPicks = await loadForWrite(ctx, batch.id);
  const version = withPicks.version;
  for (const link of created) {
    const issue = withPicks.snapshot().issues.find((item) => item.materialId === link.materialId);
    if (issue) withPicks.attachPickOrder({ issueId: issue.id, pickOrderId: link.pickOrderId });
  }
  await ctx.uow.production.save(withPicks, version);

  await ctx.uow.audit.record({
    action: "BATCH_MATERIALS_REQUESTED",
    entity: "ProductionBatch",
    entityId: batch.id,
    actor: ctx.actor,
    details: { created, failed },
  });

  return { batch: await reload(ctx, batch.id), createdPicks: created, unavailable: failed };
}

/**
 * Called after a pick order reaches a terminal state. Copies what was physically
 * picked onto the material issue — this is the moment the batch gains its lot-level
 * traceability.
 */
export async function confirmBatchMaterialIssue(ctx: UseCaseContext, input: { pickOrderId: string }) {
  const batch = await ctx.uow.production.findByPickOrderId(input.pickOrderId);
  if (!batch) return null;

  const pick = await ctx.uow.picking.findById(input.pickOrderId);
  if (!pick) return null;

  const issue = batch.snapshot().issues.find((item) => item.pickOrderId === input.pickOrderId);
  if (!issue) return null;

  const expectedVersion = batch.version;
  batch.recordIssue({
    issueId: issue.id,
    issuedUnits: Math.min(pick.pickedUnits, issue.requiredUnits),
    actorId: ctx.actor.id,
    now: ctx.clock.now(),
  });
  await ctx.uow.production.save(batch, expectedVersion);
  await ctx.uow.audit.record({
    action: "BATCH_MATERIAL_ISSUED",
    entity: "ProductionBatch",
    entityId: batch.id,
    actor: ctx.actor,
    details: {
      materialId: issue.materialId,
      pickOrderId: input.pickOrderId,
      requiredUnits: issue.requiredUnits,
      issuedUnits: pick.pickedUnits,
    },
  });

  return toBatchView(batch);
}

export async function completeProductionBatch(ctx: UseCaseContext, input: { batchId: string }) {
  requireRole(ctx.actor, ["SUPERVISOR"]);

  const batch = await loadForWrite(ctx, input.batchId);
  const expectedVersion = batch.version;
  batch.complete(ctx.clock.now());
  await ctx.uow.production.save(batch, expectedVersion);
  await ctx.uow.audit.record({
    action: "PRODUCTION_BATCH_COMPLETED",
    entity: "ProductionBatch",
    entityId: batch.id,
    actor: ctx.actor,
    details: { issues: batch.snapshot().issues.map((issue) => ({ materialId: issue.materialId, issuedUnits: issue.issuedUnits })) },
  });

  return reload(ctx, batch.id);
}

export async function cancelProductionBatch(ctx: UseCaseContext, input: { batchId: string; reason?: string }) {
  requireRole(ctx.actor, ["SUPERVISOR"]);

  const batch = await loadForWrite(ctx, input.batchId);
  const expectedVersion = batch.version;
  batch.cancel(ctx.clock.now());
  await ctx.uow.production.save(batch, expectedVersion);
  await ctx.uow.audit.record({
    action: "PRODUCTION_BATCH_CANCELLED",
    entity: "ProductionBatch",
    entityId: batch.id,
    actor: ctx.actor,
    details: { reason: input.reason ?? null },
  });

  return reload(ctx, batch.id);
}

/** The regulator-facing answer to "which lots went into this batch". */
export async function getBatchTraceability(ctx: UseCaseContext, input: { batchId: string }) {
  const batch = await ctx.uow.production.findById(input.batchId);
  if (!batch) throw new DomainError("MATERIAL_NOT_FOUND", "Production batch was not found.", input);

  const rows = await ctx.uow.production.traceability(input.batchId);
  return {
    batch: toBatchView(batch),
    materials: rows.map((row) => toTraceabilityView(row, ctx)),
  };
}
