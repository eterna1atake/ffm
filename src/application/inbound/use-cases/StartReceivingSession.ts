import { ReceivingSession } from "../../../domain/inbound/entities/ReceivingSession";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import { minutesFromNow, type UseCaseContext } from "../../shared/UseCaseContext";
import { toSessionView } from "../dto";
import { scanReceivingLocation } from "./ScanReceivingLocation";

export type StartReceivingSessionInput = { qrValue: string };

/**
 * Opens a receiving session and takes a capacity hold on the zone.
 *
 * Re-entrant on purpose: an operator who reloads the scanner gets their existing
 * session back instead of a 409 — one open session per user is enforced by the
 * `activeKey` unique index, so a lost race also lands here.
 */
export async function startReceivingSession(ctx: UseCaseContext, input: StartReceivingSessionInput) {
  requireRole(ctx.actor, ["RECEIVER"]);

  const existing = await ctx.uow.inbound.findActiveSessionByUser(ctx.actor.id);
  if (existing) return toSessionView(existing);

  const location = await scanReceivingLocation(ctx, input);
  const now = ctx.clock.now();
  const reservationExpiresAt = minutesFromNow(now, ctx.config.receivingSessionTtlMinutes);

  const session = ReceivingSession.start({
    id: ctx.ids.next(),
    userId: ctx.actor.id,
    location,
    reservationExpiresAt,
    startedAt: now,
  });

  await ctx.uow.inbound.createSession(session);
  await ctx.uow.inbound.holdZoneCapacity({
    sessionId: session.id,
    zoneId: location.zoneId,
    reservedUnits: 0,
    reservedBy: ctx.actor.id,
    expiresAt: reservationExpiresAt,
  });
  await ctx.uow.audit.record({
    action: "RECEIVING_SESSION_STARTED",
    entity: "ReceivingSession",
    entityId: session.id,
    actor: ctx.actor,
    details: { zoneId: location.zoneId, materialId: location.materialId },
  });

  return toSessionView(session);
}
