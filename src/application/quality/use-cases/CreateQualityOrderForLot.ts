import { QualityOrder } from "../../../domain/quality/entities/QualityOrder";
import type { UseCaseContext } from "../../shared/UseCaseContext";

export type CreateQualityOrderForLotInput = {
  lotId: string;
  materialId: string;
  supplierId: string;
  receiptId?: string | null;
  receiptNumber?: string | null;
  receiptLineId?: string | null;
  priority?: string;
};

/**
 * Raises the QC order that gates a freshly received lot.
 *
 * Called from within ConfirmReceipt's transaction, so it must be idempotent on
 * its own key: a replayed receipt confirmation must not create a second order.
 */
export async function createQualityOrderForLot(ctx: UseCaseContext, input: CreateQualityOrderForLotInput) {
  const idempotencyKey = `qc-lot-${input.receiptId ?? "manual"}-${input.lotId}`;
  const existing = await ctx.uow.quality.findByIdempotencyKey(idempotencyKey);
  if (existing) return existing.snapshot();

  const template = await ctx.uow.quality.ensureTemplateForMaterial(input.materialId);
  const now = ctx.clock.now();
  const id = ctx.ids.next();

  const order = QualityOrder.create({
    id,
    qcNumber: ctx.ids.documentNumber("QC", now),
    materialId: input.materialId,
    lotId: input.lotId,
    supplierId: input.supplierId,
    inspectionTemplateId: template.id,
    inspectionTemplateVersion: template.version,
    priority: input.priority,
  });

  await ctx.uow.quality.create(order, {
    idempotencyKey,
    createdBy: ctx.actor.id,
    receiptId: input.receiptId ?? null,
    receiptNumber: input.receiptNumber ?? null,
    receiptLineId: input.receiptLineId ?? null,
  });
  await ctx.uow.audit.record({
    action: "QC_ORDER_CREATED",
    entity: "QualityOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { qcNumber: order.qcNumber, lotId: input.lotId, receiptId: input.receiptId ?? null },
  });

  return order.snapshot();
}
