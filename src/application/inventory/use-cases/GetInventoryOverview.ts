import { FefoAllocator } from "../../../domain/inventory/services/FefoAllocator";
import { FefoEligibility } from "../../../domain/inventory/services/FefoEligibility";
import type { StockLot } from "../../../domain/inventory/entities/StockLot";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import type { UseCaseContext } from "../../shared/UseCaseContext";

function lotView(ctx: UseCaseContext, lot: StockLot, eligibility: FefoEligibility, now: Date) {
  const reason = eligibility.reasonFor(lot, now);
  return {
    stockLineId: lot.stockLineId,
    lotId: lot.lotId,
    lotNumber: lot.lotNumber,
    zoneId: lot.zoneId,
    zoneNumber: lot.zoneNumber,
    qrZoneCode: lot.qrZoneCode,
    onHandUnits: lot.onHand.value,
    reservedUnits: lot.reserved.value,
    availableUnits: lot.available.value,
    status: lot.status,
    qcStatus: lot.qcStatus,
    expiryAt: lot.expiryAt.toISOString(),
    effectiveExpiry: lot.effectiveExpiry.toISOString(),
    expiryState: ctx.calendar.state(lot.effectiveExpiry, now),
    daysUntilExpiry: ctx.calendar.daysUntil(lot.effectiveExpiry, now),
    receivedAt: lot.receivedAt.toISOString(),
    fefoEligible: reason === null,
    ineligibleReason: reason,
  };
}

/**
 * Container board: one row per container with its zone utilisation and how much
 * of the stock inside is actually pickable.
 */
export async function getContainerOverview(ctx: UseCaseContext) {
  const now = ctx.clock.now();
  const materials = await ctx.uow.materials.listActive();
  const candidates = await ctx.uow.stockReader.findPickCandidates({ now });
  const eligibility = new FefoEligibility(ctx.calendar);
  const fefo = new FefoAllocator(eligibility);

  const containers = await Promise.all(
    materials
      .filter((material) => material.containerId)
      .map(async (material) => {
        const lots = candidates.filter((lot) => lot.containerId === material.containerId);
        const onHand = lots.reduce((sum, lot) => sum + lot.onHand.value, 0);
        const reserved = lots.reduce((sum, lot) => sum + lot.reserved.value, 0);
        const zones = new Map<string, number>();
        for (const lot of lots) zones.set(lot.zoneId, (zones.get(lot.zoneId) ?? 0) + lot.onHand.value);

        const expiring = lots.filter((lot) => {
          const state = ctx.calendar.state(lot.effectiveExpiry, now);
          return state === "EXPIRING_SOON" || state === "EXPIRING_TODAY";
        }).length;
        const expired = lots.filter((lot) => ctx.calendar.isExpired(lot.effectiveExpiry, now)).length;

        return {
          containerId: material.containerId!,
          containerCode: material.containerCode!,
          materialId: material.id,
          materialSku: material.sku,
          materialName: material.name,
          displayUnit: material.displayUnit,
          onHandUnits: onHand,
          reservedUnits: reserved,
          availableToPickUnits: fefo.availableToPick(lots, material.id, now).value,
          occupiedZones: zones.size,
          lotCount: new Set(lots.map((lot) => lot.lotId)).size,
          expiringSoonLots: expiring,
          expiredLots: expired,
          pendingQcLots: lots.filter((lot) => lot.qcStatus === "PENDING" || lot.qcStatus === "IN_INSPECTION").length,
        };
      }),
  );

  return { containers };
}

/** Zone-by-zone detail inside one container. */
export async function getContainerInventory(ctx: UseCaseContext, input: { containerId: string }) {
  const now = ctx.clock.now();
  const materials = await ctx.uow.materials.listActive();
  const material = materials.find(
    (item) => item.containerId === input.containerId || item.containerCode === input.containerId,
  );
  if (!material?.containerId) {
    throw new DomainError("LOCATION_NOT_FOUND", "Container was not found.", { containerId: input.containerId });
  }

  const lots = await ctx.uow.stockReader.findPickCandidates({ materialId: material.id, now });
  const eligibility = new FefoEligibility(ctx.calendar);
  const inContainer = lots.filter((lot) => lot.containerId === material.containerId);

  const byZone = new Map<string, StockLot[]>();
  for (const lot of inContainer) {
    byZone.set(lot.zoneId, [...(byZone.get(lot.zoneId) ?? []), lot]);
  }

  const zones = await Promise.all(
    [...byZone.entries()].map(async ([zoneId, zoneLots]) => {
      const capacity = await ctx.uow.locations.capacityOf(zoneId, { now });
      return {
        zoneId,
        zoneNumber: zoneLots[0].zoneNumber,
        qrZoneCode: zoneLots[0].qrZoneCode,
        capacityUnits: capacity.capacity.value,
        onHandUnits: capacity.current.value,
        reservedCapacityUnits: capacity.reserved.value,
        remainingUnits: capacity.remaining.value,
        utilizationPercentage: capacity.utilizationPercentage,
        isBlocked: capacity.isBlocked,
        lots: zoneLots
          .sort(FefoEligibility.compare)
          .map((lot) => lotView(ctx, lot, eligibility, now)),
      };
    }),
  );

  return {
    container: {
      id: material.containerId,
      code: material.containerCode,
      materialId: material.id,
      materialSku: material.sku,
      materialName: material.name,
      displayUnit: material.displayUnit,
    },
    zones: zones.sort((a, b) => a.zoneNumber - b.zoneNumber),
  };
}

/** Flat stock query with the FEFO verdict per line — used by reports and debugging. */
export async function listStock(
  ctx: UseCaseContext,
  input?: { materialId?: string; zoneId?: string; onlyEligible?: boolean },
) {
  const now = ctx.clock.now();
  const lots = await ctx.uow.stockReader.findPickCandidates({
    materialId: input?.materialId,
    zoneId: input?.zoneId,
    now,
  });
  const eligibility = new FefoEligibility(ctx.calendar);

  const items = lots
    .map((lot) => ({
      ...lotView(ctx, lot, eligibility, now),
      materialId: lot.materialId,
      materialSku: lot.materialSku,
      materialName: lot.materialName,
      containerCode: lot.containerCode,
      displayUnit: lot.displayUnit,
    }))
    .filter((item) => !input?.onlyEligible || item.fefoEligible);

  return {
    items,
    totals: {
      onHandUnits: items.reduce((sum, item) => sum + item.onHandUnits, 0),
      reservedUnits: items.reduce((sum, item) => sum + item.reservedUnits, 0),
      availableUnits: items.reduce((sum, item) => sum + item.availableUnits, 0),
    },
  };
}
