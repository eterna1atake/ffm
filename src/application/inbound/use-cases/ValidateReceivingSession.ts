import { DomainError } from "../../../domain/shared/errors/DomainError";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { ReceivingStep } from "../../../domain/inbound/entities/ReceivingSession";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toSessionView } from "../dto";

/** Runs the full pre-commit check and advances the session to REVIEW. */
export async function validateReceivingSession(ctx: UseCaseContext, input: { sessionId: string }) {
  requireRole(ctx.actor, ["RECEIVER"]);

  const session = await ctx.uow.inbound.findSessionById(input.sessionId, { lock: true });
  if (!session) throw new DomainError("RECEIPT_NOT_FOUND", undefined, { sessionId: input.sessionId });

  const expectedVersion = session.version;
  session.assertReservationValid(ctx.clock.now());

  const capacity = await ctx.uow.locations.capacityOf(session.location.zoneId, {
    excludeSessionId: session.id,
    now: ctx.clock.now(),
  });
  session.refreshCapacity(capacity);
  session.moveToReview(capacity);

  await ctx.uow.inbound.saveSession(session, expectedVersion);
  return toSessionView(session);
}

/** Plain step navigation (Back from review). No validation, no side effects. */
export async function setReceivingStep(ctx: UseCaseContext, input: { sessionId: string; step: ReceivingStep }) {
  requireRole(ctx.actor, ["RECEIVER"]);

  const session = await ctx.uow.inbound.findSessionById(input.sessionId, { lock: true });
  if (!session) throw new DomainError("RECEIPT_NOT_FOUND", undefined, { sessionId: input.sessionId });

  const expectedVersion = session.version;
  session.moveToStep(input.step);
  await ctx.uow.inbound.saveSession(session, expectedVersion);
  return toSessionView(session);
}
