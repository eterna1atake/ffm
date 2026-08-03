import { DomainError } from "../../../domain/shared/errors/DomainError";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import { createQualityOrderForLot } from "../../quality/use-cases/CreateQualityOrderForLot";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toReceiptView, type ReceiptView } from "../dto";

export type ConfirmReceiptInput = {
  sessionId: string;
  idempotencyKey: string;
  supplierId?: string | null;
};

export type ConfirmReceiptResult = {
  receipt: ReceiptView;
  qualityOrder: { id: string; qcNumber: string; status: string };
  replayed: boolean;
};

const SCOPE = "inbound.confirm-receipt";

/**
 * Commits a receiving session. One transaction, in this order:
 *
 *   1. claim the idempotency key            (duplicate submit → original response)
 *   2. re-verify the capacity hold          (expired hold → RESERVATION_EXPIRED)
 *   3. upsert the lot as PENDING_QC         (lot identity = material + lot number)
 *   4. move the balance into the zone       (LotStockLine + ledger row)
 *   5. write the receipt and its line
 *   6. close the session and free the hold
 *   7. raise the QC order that gates the lot
 *
 * Nothing here is reachable without the session having already passed
 * `assertReadyToConfirm`, and the check is repeated against freshly measured
 * capacity because minutes may have passed since REVIEW.
 */
export async function confirmReceipt(ctx: UseCaseContext, input: ConfirmReceiptInput): Promise<ConfirmReceiptResult> {
  requireRole(ctx.actor, ["RECEIVER"]);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const claim = await ctx.uow.idempotency.begin<ConfirmReceiptResult>({
    scope: SCOPE,
    key: input.idempotencyKey,
    // Fingerprint the whole request, not just the session: the same key carrying a
    // different body is a client bug and must surface as IDEMPOTENCY_CONFLICT.
    payload: { sessionId: input.sessionId, supplierId: input.supplierId ?? null },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return { ...claim.response, replayed: true };

  const now = ctx.clock.now();
  const session = await ctx.uow.inbound.findSessionById(input.sessionId, { lock: true });
  if (!session) throw new DomainError("RECEIPT_NOT_FOUND", undefined, { sessionId: input.sessionId });
  if (!session.isActive) throw new DomainError("RECEIPT_LOCKED", undefined, { sessionId: session.id });

  const hold = await ctx.uow.inbound.findActiveZoneHold({ sessionId: session.id, now });
  if (!hold) throw new DomainError("RESERVATION_EXPIRED", undefined, { sessionId: session.id });
  session.assertReservationValid(now);

  // The hold covers this session's own quantity, so it is excluded from the
  // capacity read — otherwise the operator would be blocked by their own draft.
  const capacity = await ctx.uow.locations.capacityOf(session.location.zoneId, {
    excludeSessionId: session.id,
    now,
  });
  session.refreshCapacity(capacity);
  session.assertReadyToConfirm(capacity);

  const details = session.confirmedDetails();
  const expectedVersion = session.version;

  const lot = await ctx.uow.inbound.upsertLot({
    materialId: session.location.materialId,
    lotNumber: details.supplierLotNumber,
    supplierName: details.supplierName,
    expiryAt: details.expiryAt,
    receivedAt: session.startedAt,
  });

  const balance = await ctx.uow.stockWriter.receive({
    lotId: lot.lotId,
    zoneId: session.location.zoneId,
    quantityUnits: details.quantityUnits,
  });

  const receiptId = ctx.ids.next();
  const receipt = await ctx.uow.inbound.createReceipt({
    id: receiptId,
    receiptNumber: ctx.ids.documentNumber("RCV", now),
    status: "COMPLETED",
    materialId: session.location.materialId,
    zoneId: session.location.zoneId,
    supplierName: details.supplierName,
    supplierLotNumber: details.supplierLotNumber,
    expiryAt: details.expiryAt,
    quantityUnits: details.quantityUnits,
    unit: details.unit,
    remark: details.note,
    locationSnapshot: session.location,
    receivedAt: session.startedAt,
    receivedBy: session.userId,
    completedAt: now,
    idempotencyKey: input.idempotencyKey,
    line: {
      lotId: lot.lotId,
      supplierLotNumber: details.supplierLotNumber,
      expiryAt: details.expiryAt,
      quantityUnits: details.quantityUnits,
      unit: details.unit,
    },
  });

  await ctx.uow.ledger.append({
    transactionType: "RECEIPT",
    materialId: session.location.materialId,
    lotId: lot.lotId,
    containerId: session.location.containerId,
    destinationZoneId: session.location.zoneId,
    quantityUnits: details.quantityUnits,
    quantityBefore: balance.quantityBefore,
    quantityAfter: balance.quantityAfter,
    referenceType: "INBOUND_RECEIPT",
    referenceId: receipt.id,
    reason: details.note,
    performedBy: ctx.actor.id,
    idempotencyKey: `receipt-${receipt.id}`,
  });

  session.complete(now);
  await ctx.uow.inbound.closeSession({
    session: session.snapshot(),
    expectedVersion,
    outcomeReceiptId: receipt.id,
  });
  await ctx.uow.inbound.releaseZoneHold({ sessionId: session.id, now });

  const qualityOrder = await createQualityOrderForLot(ctx, {
    lotId: lot.lotId,
    materialId: session.location.materialId,
    supplierId: input.supplierId?.trim() || details.supplierName,
    receiptId: receipt.id,
    receiptNumber: receipt.receiptNumber,
  });

  await ctx.uow.audit.record({
    action: "RECEIPT_CONFIRMED",
    entity: "InboundReceipt",
    entityId: receipt.id,
    actor: ctx.actor,
    details: {
      sessionId: session.id,
      lotId: lot.lotId,
      zoneId: session.location.zoneId,
      quantityUnits: details.quantityUnits,
      quantityBefore: balance.quantityBefore,
      quantityAfter: balance.quantityAfter,
      qualityOrderId: qualityOrder.id,
    },
  });

  const result: ConfirmReceiptResult = {
    receipt: toReceiptView(receipt),
    qualityOrder: { id: qualityOrder.id, qcNumber: qualityOrder.qcNumber, status: qualityOrder.status },
    replayed: false,
  };

  await ctx.uow.idempotency.complete({
    scope: SCOPE,
    key: input.idempotencyKey,
    response: result,
    resourceId: receipt.id,
  });

  return result;
}
