import type { StockTransfer, StockTransferProps } from "../../domain/transfer/entities/StockTransfer";
import type { WarehouseCalendar } from "../../domain/shared/services/WarehouseCalendar";
import type { TransferListItem } from "./ports/ITransferRepository";

export function toTransferView(
  transfer: StockTransfer | StockTransferProps,
  _calendar: WarehouseCalendar,
  now: Date,
) {
  const props = "snapshot" in transfer ? transfer.snapshot() : transfer;
  return {
    id: props.id,
    transferNumber: props.transferNumber,
    status: props.status,
    materialId: props.materialId,
    materialSku: props.materialSku,
    materialName: props.materialName,
    displayUnit: props.displayUnit,
    quantityUnits: props.quantityUnits,
    reasonCode: props.reasonCode,
    note: props.note,
    source: props.source,
    destination: props.destination,
    lotVerified: props.lotVerified,
    reservationExpiresAt: props.reservationExpiresAt?.toISOString() ?? null,
    reservationSecondsLeft: props.reservationExpiresAt
      ? Math.max(Math.floor((props.reservationExpiresAt.getTime() - now.getTime()) / 1000), 0)
      : null,
    createdBy: props.createdBy,
    confirmedBy: props.confirmedBy,
    confirmedAt: props.confirmedAt?.toISOString() ?? null,
    cancelledReason: props.cancelledReason,
    version: props.version,
  };
}

export function toTransferListItemView(item: TransferListItem) {
  return {
    ...item,
    createdAt: item.createdAt.toISOString(),
    confirmedAt: item.confirmedAt?.toISOString() ?? null,
    reservationExpiresAt: item.reservationExpiresAt?.toISOString() ?? null,
    detailPath: `/stock-transfers/${item.id}`,
  };
}
