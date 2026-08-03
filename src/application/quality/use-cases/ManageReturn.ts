import { DomainError } from "../../../domain/shared/errors/DomainError";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toReturnView } from "../dto";

export async function listReturns(
  ctx: UseCaseContext,
  input?: { search?: string; status?: string; limit?: number },
) {
  const items = await ctx.uow.quality.listReturns(input);
  return { items: items.map(toReturnView) };
}

export async function getReturnDetail(ctx: UseCaseContext, input: { returnId: string }) {
  const preparation = await ctx.uow.quality.findReturnById(input.returnId);
  if (!preparation) throw new DomainError("QC_ORDER_NOT_FOUND", "Return preparation was not found.", input);

  const lines = await ctx.uow.stockReader.findStockLinesByLot(preparation.snapshot().lotId);
  return {
    return: toReturnView(preparation),
    locations: lines.map((line) => ({
      stockLineId: line.stockLineId,
      containerCode: line.containerCode,
      zoneNumber: line.zoneNumber,
      qrZoneCode: line.qrZoneCode,
      quantityUnits: line.onHand.value,
      reservedUnits: line.reserved.value,
      status: line.status,
    })),
  };
}

export async function updateReturn(
  ctx: UseCaseContext,
  input: {
    returnId: string;
    returnZoneId?: string | null;
    packageCount?: number | null;
    packagingNote?: string | null;
    returnNote?: string | null;
    supplierReference?: string | null;
    pickupDate?: Date | null;
  },
) {
  requireRole(ctx.actor, ["WAREHOUSE_OPERATOR"]);

  const preparation = await ctx.uow.quality.findReturnById(input.returnId, { lock: true });
  if (!preparation) throw new DomainError("QC_ORDER_NOT_FOUND", "Return preparation was not found.", input);

  if (input.returnZoneId) {
    const zone = await ctx.uow.locations.findZoneById(input.returnZoneId);
    if (!zone) throw new DomainError("ZONE_NOT_FOUND", undefined, { zoneId: input.returnZoneId });
  }

  preparation.updateDetails(input);
  await ctx.uow.quality.saveReturn(preparation);
  return toReturnView(preparation);
}

/** Staging complete: the rejected stock is physically ready for the supplier pickup. */
export async function markReturnReady(ctx: UseCaseContext, input: { returnId: string }) {
  requireRole(ctx.actor, ["SUPERVISOR"]);

  const preparation = await ctx.uow.quality.findReturnById(input.returnId, { lock: true });
  if (!preparation) throw new DomainError("QC_ORDER_NOT_FOUND", "Return preparation was not found.", input);

  preparation.markReady({ actorId: ctx.actor.id, now: ctx.clock.now() });
  await ctx.uow.quality.saveReturn(preparation);
  await ctx.uow.stockWriter.setLotStatus({ lotId: preparation.lotId, status: "RETURN_READY" });
  await ctx.uow.audit.record({
    action: "RETURN_PREPARED",
    entity: "ReturnPreparation",
    entityId: preparation.id,
    actor: ctx.actor,
    details: { statusAfter: preparation.status },
  });

  return toReturnView(preparation);
}

/**
 * The stock physically leaves the warehouse. Units are written off zone by zone
 * with a RETURN_TO_SUPPLIER ledger row each, and the lot is marked RETURNED once
 * nothing is left.
 */
export async function confirmReturned(ctx: UseCaseContext, input: { returnId: string; idempotencyKey: string }) {
  requireRole(ctx.actor, ["SUPERVISOR"]);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const claim = await ctx.uow.idempotency.begin<{ return: ReturnType<typeof toReturnView> }>({
    scope: "quality.confirm-returned",
    key: input.idempotencyKey,
    payload: { returnId: input.returnId },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return { ...claim.response, replayed: true };

  const preparation = await ctx.uow.quality.findReturnById(input.returnId, { lock: true });
  if (!preparation) throw new DomainError("QC_ORDER_NOT_FOUND", "Return preparation was not found.", input);

  const props = preparation.snapshot();
  // `returnZoneId` is the staging location for the pickup paperwork, not the source
  // of the stock — the units are written off from wherever the lot actually sits.
  const lines = await ctx.uow.stockReader.findStockLinesByLot(props.lotId, { lock: true });
  const onHand = lines.reduce((sum, line) => sum + line.onHand.value, 0);

  if (onHand < props.quantityUnits) {
    throw new DomainError(
      "INSUFFICIENT_STOCK",
      `Cannot return ${props.quantityUnits} ${props.unit}. Only ${onHand} remains on hand.`,
      { lotId: props.lotId, requested: props.quantityUnits, onHand },
    );
  }

  let remaining = props.quantityUnits;
  for (const line of lines) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, line.available.value);
    if (take <= 0) continue;

    const result = await ctx.uow.stockWriter.writeOff({
      stockLineId: line.stockLineId,
      expectedVersion: line.version,
      quantityUnits: take,
    });
    await ctx.uow.ledger.append({
      transactionType: "RETURN_TO_SUPPLIER",
      materialId: props.materialId,
      lotId: props.lotId,
      containerId: line.containerId,
      sourceZoneId: line.zoneId,
      quantityUnits: take,
      quantityBefore: result.quantityBefore,
      quantityAfter: result.quantityAfter,
      referenceType: "RETURN_PREPARATION",
      referenceId: preparation.id,
      reason: props.failureCategory,
      performedBy: ctx.actor.id,
      idempotencyKey: `return-${preparation.id}-${line.stockLineId}`,
    });
    remaining -= take;
  }

  if (remaining > 0) {
    throw new DomainError("INSUFFICIENT_STOCK", "On-hand quantity changed while confirming the return.", {
      lotId: props.lotId,
      shortfall: remaining,
    });
  }

  preparation.confirmReturned({ actorId: ctx.actor.id, now: ctx.clock.now() });
  await ctx.uow.quality.saveReturn(preparation);

  const left = await ctx.uow.stockReader.findStockLinesByLot(props.lotId);
  if (left.every((line) => line.onHand.isZero())) {
    await ctx.uow.stockWriter.setLotStatus({ lotId: props.lotId, status: "RETURNED" });
  }

  await ctx.uow.audit.record({
    action: "RETURN_CONFIRMED",
    entity: "ReturnPreparation",
    entityId: preparation.id,
    actor: ctx.actor,
    details: { quantityUnits: props.quantityUnits, lotId: props.lotId },
  });

  const result = { return: toReturnView(preparation) };
  await ctx.uow.idempotency.complete({
    scope: "quality.confirm-returned",
    key: input.idempotencyKey,
    response: result,
    resourceId: preparation.id,
  });

  return { ...result, replayed: false };
}
