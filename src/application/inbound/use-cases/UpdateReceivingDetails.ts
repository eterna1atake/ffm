import { DomainError } from "../../../domain/shared/errors/DomainError";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toSessionView } from "../dto";

export type UpdateReceivingDetailsInput = {
  sessionId: string;
  supplierName?: string | null;
  supplierLotNumber?: string | null;
  expiryAt?: string | null;
  quantityUnits?: number | null;
  note?: string | null;
  /** Sent back by the client to detect a stale form. */
  version?: number;
};

/**
 * Saves draft details. Capacity is re-measured on every save (excluding this
 * session's own hold) so the operator sees a truthful remaining figure, and the
 * hold is resized to the entered quantity.
 */
export async function updateReceivingDetails(ctx: UseCaseContext, input: UpdateReceivingDetailsInput) {
  requireRole(ctx.actor, ["RECEIVER"]);

  const session = await ctx.uow.inbound.findSessionById(input.sessionId, { lock: true });
  if (!session) throw new DomainError("RECEIPT_NOT_FOUND", undefined, { sessionId: input.sessionId });
  if (session.userId !== ctx.actor.id) requireRole(ctx.actor, ["SUPERVISOR"]);

  const expectedVersion = session.version;
  if (input.version !== undefined && input.version !== expectedVersion) {
    throw new DomainError("OPTIMISTIC_LOCK_FAILURE", undefined, {
      expected: input.version,
      actual: expectedVersion,
    });
  }

  session.assertReservationValid(ctx.clock.now());
  session.enterDetails({
    supplierName: input.supplierName,
    supplierLotNumber: input.supplierLotNumber,
    expiryAt: input.expiryAt === undefined ? undefined : input.expiryAt === null ? null : parseExpiry(input.expiryAt),
    quantityUnits: input.quantityUnits,
    note: input.note,
  });

  const capacity = await ctx.uow.locations.capacityOf(session.location.zoneId, {
    excludeSessionId: session.id,
    now: ctx.clock.now(),
  });
  if (session.quantityUnits !== null) capacity.assertReceivable(session.quantityUnits);
  session.refreshCapacity(capacity);

  await ctx.uow.inbound.saveSession(session, expectedVersion);
  if (session.quantityUnits !== null) {
    await ctx.uow.inbound.updateZoneHold({ sessionId: session.id, reservedUnits: session.quantityUnits });
  }

  return toSessionView(session);
}

function parseExpiry(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new DomainError("EXPIRY_INVALID", "Expiry date is not a valid date.", { value });
  }
  return parsed;
}
