import { DomainError } from "../../../domain/shared/errors/DomainError";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toReceiptView } from "../dto";

export type CancelReceivingSessionInput = { sessionId: string; reason?: string };

/**
 * Abandons a session. The cancellation is materialised as a CANCELLED receipt so
 * the audit trail shows what was attempted, and the capacity hold is freed
 * immediately rather than waiting for its TTL.
 */
export async function cancelReceivingSession(ctx: UseCaseContext, input: CancelReceivingSessionInput) {
  requireRole(ctx.actor, ["RECEIVER"]);

  const session = await ctx.uow.inbound.findSessionById(input.sessionId, { lock: true });
  if (!session) throw new DomainError("RECEIPT_NOT_FOUND", undefined, { sessionId: input.sessionId });
  if (!session.isActive) {
    const existing = await ctx.uow.inbound.findReceiptById(input.sessionId);
    if (existing) return toReceiptView(existing);
    throw new DomainError("RECEIPT_LOCKED", undefined, { sessionId: session.id });
  }

  const now = ctx.clock.now();
  const expectedVersion = session.version;
  const receiptId = ctx.ids.next();

  const receipt = await ctx.uow.inbound.createReceipt({
    id: receiptId,
    receiptNumber: ctx.ids.documentNumber("RCV", now),
    status: "CANCELLED",
    materialId: session.location.materialId,
    zoneId: session.location.zoneId,
    supplierName: session.supplierName,
    supplierLotNumber: session.supplierLotNumber,
    expiryAt: session.expiryAt,
    quantityUnits: session.quantityUnits,
    unit: session.unit,
    remark: input.reason?.trim() || session.note,
    locationSnapshot: session.location,
    receivedAt: session.startedAt,
    receivedBy: session.userId,
    completedAt: now,
    idempotencyKey: `cancel-${session.id}`,
    line: null,
  });

  session.cancel(now);
  await ctx.uow.inbound.closeSession({
    session: session.snapshot(),
    expectedVersion,
    outcomeReceiptId: receipt.id,
  });
  await ctx.uow.inbound.releaseZoneHold({ sessionId: session.id, now });
  await ctx.uow.audit.record({
    action: "RECEIVING_SESSION_CANCELLED",
    entity: "InboundReceipt",
    entityId: receipt.id,
    actor: ctx.actor,
    details: { sessionId: session.id, reason: input.reason?.trim() ?? null },
  });

  return toReceiptView(receipt);
}
