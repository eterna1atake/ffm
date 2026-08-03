import { DomainError } from "../../../domain/shared/errors/DomainError";
import { LocationQr } from "../../../domain/shared/value-objects/LocationQr";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { buildReceivingLocation } from "../dto";

export type ScanReceivingLocationInput = { qrValue: string };

/**
 * Step 1 of receiving: turn a scanned label into a usable location, or explain
 * exactly why it cannot be used. Every scan is recorded for traceability.
 */
export async function scanReceivingLocation(ctx: UseCaseContext, input: ScanReceivingLocationInput) {
  requireRole(ctx.actor, ["RECEIVER"]);

  try {
    const qr = LocationQr.parse(input.qrValue);
    const location = await ctx.uow.locations.resolveQr(qr);
    const capacity = await ctx.uow.locations.capacityOf(location.zoneId, { now: ctx.clock.now() });

    if (!capacity.isActive || capacity.isBlocked) {
      throw new DomainError("ZONE_NOT_AVAILABLE", undefined, { zoneId: location.zoneId });
    }
    if (capacity.remaining.isZero()) {
      throw new DomainError("ZONE_FULL", undefined, { zoneId: location.zoneId, zoneCode: location.qrZoneCode });
    }

    const lots = await ctx.uow.locations.lotsInZone(location.zoneId);
    await ctx.uow.scanJournal.record({
      userId: ctx.actor.id,
      context: "INBOUND_SCAN_LOCATION",
      qrValue: qr.payload,
      scanResult: "SUCCESS",
      scannedLocation: qr.payload,
    });

    return buildReceivingLocation({ location, capacity, lots, qrValue: qr.payload });
  } catch (error) {
    await ctx.uow.scanJournal.record({
      userId: ctx.actor.id,
      context: "INBOUND_SCAN_LOCATION",
      qrValue: String(input.qrValue ?? ""),
      scanResult: "FAILED",
      errorCode: DomainError.is(error) ? error.code : "INTERNAL_ERROR",
    });
    throw error;
  }
}
