import { DomainError } from "../../../domain/shared/errors/DomainError";
import { LocationQr } from "../../../domain/shared/value-objects/LocationQr";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { qcActionPriority, toQualityListItemView, toQualityOrderView } from "../dto";
import type { QualityListView } from "../ports/IQualityRepository";

export async function listQualityOrders(
  ctx: UseCaseContext,
  input: { view?: QualityListView; search?: string; containerCode?: string; zoneNumber?: number; limit?: number },
) {
  const now = ctx.clock.now();
  const items = await ctx.uow.quality.list(input);
  const views = items.map((item) => toQualityListItemView(item, ctx.calendar, now));

  if (input.view && input.view !== "ALL") return { items: views };
  // The default board is ordered by urgency, which the SQL ordering cannot express.
  return {
    items: [...views].sort(
      (a, b) => qcActionPriority(a) - qcActionPriority(b) || a.expiryAt.localeCompare(b.expiryAt),
    ),
  };
}

export async function getQualityOrderDetail(ctx: UseCaseContext, input: { orderId: string }) {
  const view = await ctx.uow.quality.findViewById(input.orderId);
  if (!view) throw new DomainError("QC_ORDER_NOT_FOUND", undefined, { orderId: input.orderId });

  const audit = await ctx.uow.quality.auditTrail({ entity: "QualityOrder", entityId: input.orderId });
  return {
    order: toQualityOrderView(view, ctx.calendar, ctx.clock.now()),
    audit: audit.map((entry) => ({ ...entry, createdAt: entry.createdAt.toISOString() })),
  };
}

/** QC scan screen: which lots sit in the scanned zone and what is their QC state. */
export async function scanQualityLocation(ctx: UseCaseContext, input: { qrValue: string }) {
  const qr = LocationQr.parse(input.qrValue);
  const location = await ctx.uow.locations.resolveQr(qr);
  const now = ctx.clock.now();

  const [lots, orders] = await Promise.all([
    ctx.uow.locations.lotsInZone(location.zoneId),
    ctx.uow.quality.listByZone(location.zoneId),
  ]);

  await ctx.uow.scanJournal.record({
    userId: ctx.actor.id,
    context: "QC_SCAN_LOCATION",
    qrValue: qr.payload,
    scanResult: "SUCCESS",
    scannedLocation: qr.payload,
  });

  return {
    location: {
      zoneId: location.zoneId,
      zoneNumber: location.zoneNumber,
      qrZoneCode: location.qrZoneCode,
      containerCode: location.containerCode,
      materialId: location.materialId,
      materialSku: location.materialSku,
      materialName: location.materialName,
    },
    lots: lots.map((lot) => {
      const order = orders.find((item) => item.lotNumber === lot.lotNumber);
      return {
        lotId: lot.lotId,
        lotNumber: lot.lotNumber,
        expiryAt: lot.expiryAt.toISOString(),
        expiryState: ctx.calendar.state(lot.expiryAt, now),
        quantityUnits: lot.quantityUnits,
        reservedUnits: lot.reservedUnits,
        status: lot.status,
        qcStatus: lot.qcStatus,
        qualityOrderId: order?.id ?? null,
        qcNumber: order?.qcNumber ?? null,
        qualityOrderStatus: order?.status ?? null,
      };
    }),
  };
}
