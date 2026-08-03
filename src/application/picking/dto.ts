import type { PickOrder, PickOrderProps } from "../../domain/picking/entities/PickOrder";
import type { WarehouseCalendar } from "../../domain/shared/services/WarehouseCalendar";
import type { PickOrderListItem } from "./ports/IPickRepository";

export function toPickOrderView(order: PickOrder | PickOrderProps, calendar: WarehouseCalendar, now: Date) {
  const props = "snapshot" in order ? order.snapshot() : order;
  const current = props.allocations.find((line) => !["PICKED", "SHORT_PICKED", "CANCELLED"].includes(line.status));

  return {
    id: props.id,
    pickNumber: props.pickNumber,
    status: props.status,
    destination: props.destination,
    materialId: props.materialId,
    materialSku: props.materialSku,
    materialName: props.materialName,
    displayUnit: props.displayUnit,
    requestedUnits: props.requestedUnits,
    allocatedUnits: props.allocatedUnits,
    pickedUnits: props.pickedUnits,
    shortageUnits: props.shortageUnits,
    requestedBy: props.requestedBy,
    note: props.note,
    startedAt: props.startedAt?.toISOString() ?? null,
    completedAt: props.completedAt?.toISOString() ?? null,
    cancelledAt: props.cancelledAt?.toISOString() ?? null,
    cancelledReason: props.cancelledReason,
    version: props.version,
    /** The line the picker must work next — drives the whole execution screen. */
    currentAllocationId: current?.id ?? null,
    allocations: props.allocations.map((line) => ({
      id: line.id,
      sequence: line.sequence,
      stockLineId: line.stockLineId,
      lotId: line.lotId,
      lotNumber: line.lotNumber,
      zoneId: line.zoneId,
      zoneNumber: line.zoneNumber,
      qrZoneCode: line.qrZoneCode,
      containerCode: line.containerCode,
      plannedUnits: line.plannedUnits,
      pickedUnits: line.pickedUnits,
      status: line.status,
      locationVerified: line.locationVerified,
      lotVerified: line.lotVerified,
      effectiveExpiry: line.effectiveExpiry.toISOString(),
      expiryState: calendar.state(line.effectiveExpiry, now),
      shortPickReason: line.shortPickReason,
      confirmedAt: line.confirmedAt?.toISOString() ?? null,
      isCurrent: line.id === current?.id,
    })),
  };
}

export function toPickListItemView(item: PickOrderListItem) {
  return {
    ...item,
    createdAt: item.createdAt.toISOString(),
    startedAt: item.startedAt?.toISOString() ?? null,
    completedAt: item.completedAt?.toISOString() ?? null,
    cancelledAt: item.cancelledAt?.toISOString() ?? null,
    detailPath: `/picking/${item.id}`,
  };
}
