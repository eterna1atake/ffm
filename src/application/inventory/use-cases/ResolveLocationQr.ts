import { LocationQr } from "../../../domain/shared/value-objects/LocationQr";
import type { UseCaseContext } from "../../shared/UseCaseContext";

/**
 * Generic label lookup used by every scan surface (inbound, QC, transfer, pick).
 * Read-only: it reports the zone and its live capacity, and takes no holds.
 */
export async function resolveLocationQr(ctx: UseCaseContext, input: { qrValue: string }) {
  const qr = LocationQr.parse(input.qrValue);
  const location = await ctx.uow.locations.resolveQr(qr);
  const capacity = await ctx.uow.locations.capacityOf(location.zoneId, { now: ctx.clock.now() });
  const lots = await ctx.uow.locations.lotsInZone(location.zoneId);
  const now = ctx.clock.now();

  return {
    material: {
      id: location.materialId,
      sku: location.materialSku,
      name: location.materialName,
      packageType: location.packageType,
      displayUnit: location.displayUnit,
    },
    container: { id: location.containerId, code: location.containerCode },
    zone: {
      id: location.zoneId,
      number: location.zoneNumber,
      qrZoneCode: location.qrZoneCode,
      displayName: location.zoneDisplayName,
      capacityUnits: capacity.capacity.value,
      currentUnits: capacity.current.value,
      reservedUnits: capacity.reserved.value,
      remainingUnits: capacity.remaining.value,
      utilizationPercentage: capacity.utilizationPercentage,
      isBlocked: capacity.isBlocked,
    },
    lots: lots.map((lot) => ({
      lotId: lot.lotId,
      lotNumber: lot.lotNumber,
      expiryAt: lot.expiryAt.toISOString(),
      expiryState: ctx.calendar.state(lot.expiryAt, now),
      quantityUnits: lot.quantityUnits,
      reservedUnits: lot.reservedUnits,
      status: lot.status,
      qcStatus: lot.qcStatus,
    })),
  };
}
