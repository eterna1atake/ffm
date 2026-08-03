import type { Prisma, ReceivingSession as ReceivingSessionRow, InboundReceipt as InboundReceiptRow } from "@prisma/client";
import {
  ReceivingSession,
  type ReceivingLocation,
} from "../../../domain/inbound/entities/ReceivingSession";
import type { PersistedReceipt } from "../../../application/inbound/ports/IInboundRepository";

export function toReceivingSession(row: ReceivingSessionRow) {
  return ReceivingSession.rehydrate({
    id: row.id,
    userId: row.userId,
    step: row.step,
    status: row.status,
    location: row.locationSnapshot as unknown as ReceivingLocation,
    supplierName: row.supplierName,
    supplierLotNumber: row.supplierLotNumber,
    expiryAt: row.expiryAt,
    quantityUnits: row.quantityUnits,
    unit: row.unit,
    note: row.note,
    reservationExpiresAt: row.reservationExpiresAt,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    version: row.version,
  });
}

export function toPersistedReceipt(row: InboundReceiptRow): PersistedReceipt {
  return {
    id: row.id,
    receiptNumber: row.receiptNumber,
    status: row.status,
    materialId: row.materialId,
    zoneId: row.zoneId,
    supplierName: row.supplierName,
    supplierLotNumber: row.supplierLotNumber,
    expiryAt: row.expiryAt,
    quantityUnits: row.quantityUnits,
    unit: row.unit,
    remark: row.remark,
    locationSnapshot: row.locationSnapshot,
    receivedAt: row.receivedAt,
    receivedBy: row.receivedBy,
    completedAt: row.completedAt,
  };
}

export function asJson(value: unknown) {
  return value as Prisma.InputJsonValue;
}
