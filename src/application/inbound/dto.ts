import type { ReceivingSession } from "../../domain/inbound/entities/ReceivingSession";
import type { ZoneCapacity } from "../../domain/inventory/value-objects/ZoneCapacity";
import type { PersistedReceipt } from "./ports/IInboundRepository";
import type { ResolvedLocation, ZoneLotSummary } from "../inventory/ports/ILocationDirectory";
import type {
  ReceivingLocation,
  ReceivingZoneStatus,
} from "../../domain/inbound/entities/ReceivingSession";

export type ReceivingSessionView = ReturnType<typeof toSessionView>;
export type ReceiptView = ReturnType<typeof toReceiptView>;

/**
 * A zone shows QC_HOLD while anything inside it still awaits QC, MIXED when
 * dispositions disagree — the operator needs that at a glance before receiving.
 */
export function zoneStatusFrom(capacity: ZoneCapacity, lots: readonly ZoneLotSummary[]): ReceivingZoneStatus {
  if (!capacity.isActive) return "INACTIVE";
  if (capacity.isBlocked) return "BLOCKED";
  if (!lots.length) return "EMPTY";
  const statuses = new Set(lots.map((lot) => lot.status));
  if (statuses.size > 1) return "MIXED";
  return statuses.has("PENDING_QC") || statuses.has("RETEST_REQUIRED") || statuses.has("QC_IN_PROGRESS")
    ? "QC_HOLD"
    : "AVAILABLE";
}

export function buildReceivingLocation(input: {
  location: ResolvedLocation;
  capacity: ZoneCapacity;
  lots: ZoneLotSummary[];
  qrValue: string;
}): ReceivingLocation {
  const { location, capacity, lots } = input;
  return {
    zoneId: location.zoneId,
    zoneNumber: location.zoneNumber,
    qrZoneCode: location.qrZoneCode,
    containerId: location.containerId,
    containerCode: location.containerCode,
    materialId: location.materialId,
    materialSku: location.materialSku,
    materialName: location.materialName,
    packageType: location.packageType,
    unit: location.displayUnit,
    capacityUnits: capacity.capacity.value,
    currentUnits: capacity.current.value,
    reservedUnits: capacity.reserved.value,
    remainingUnits: capacity.remaining.value,
    status: zoneStatusFrom(capacity, lots),
    existingLots: lots.map((lot) => ({
      lotNumber: lot.lotNumber,
      expiryAt: lot.expiryAt.toISOString(),
      quantityUnits: lot.quantityUnits,
      status: lot.status,
    })),
    qrValue: input.qrValue,
  };
}

export function toSessionView(session: ReceivingSession) {
  return {
    id: session.id,
    kind: "SESSION" as const,
    status: session.status,
    step: session.step,
    location: session.location,
    supplierName: session.supplierName,
    supplierLotNumber: session.supplierLotNumber,
    expiryAt: session.expiryAt?.toISOString() ?? null,
    quantityUnits: session.quantityUnits,
    unit: session.unit,
    note: session.note,
    receivedBy: session.userId,
    receivedAt: session.startedAt.toISOString(),
    reservationExpiresAt: session.reservationExpiresAt.toISOString(),
    version: session.version,
  };
}

export function toReceiptView(receipt: PersistedReceipt) {
  return {
    id: receipt.id,
    kind: "RECEIPT" as const,
    receiptNumber: receipt.receiptNumber,
    status: receipt.status,
    materialId: receipt.materialId,
    zoneId: receipt.zoneId,
    location: receipt.locationSnapshot as ReceivingLocation,
    supplierName: receipt.supplierName,
    supplierLotNumber: receipt.supplierLotNumber,
    expiryAt: receipt.expiryAt?.toISOString() ?? null,
    quantityUnits: receipt.quantityUnits,
    unit: receipt.unit,
    remark: receipt.remark,
    receivedBy: receipt.receivedBy,
    receivedAt: receipt.receivedAt.toISOString(),
    completedAt: receipt.completedAt?.toISOString() ?? null,
  };
}
