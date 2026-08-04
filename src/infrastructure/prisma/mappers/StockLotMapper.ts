import { StockLot, type LotQcStatus, type LotStatus } from "../../../domain/inventory/entities/StockLot";

/**
 * Shape returned by the FEFO candidate query. Raw SQL is used there so the
 * transfer hold can be folded into `reservedUnits` and the rows can be locked
 * (`FOR UPDATE`) in one round trip. Numeric columns arrive loosely typed: the
 * driver hands back strings or a BigInt for the `SUM(...)` hold, so every
 * numeric field is normalised through `int()`.
 */
export type StockLotRow = {
  stockLineId: string;
  lotId: string;
  materialId: string;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  lotNumber: string;
  containerId: string;
  containerCode: string;
  zoneId: string;
  zoneNumber: number | string;
  qrZoneCode: string;
  quantityUnits: number | string;
  reservedUnits: number | string;
  transferHoldUnits: number | string | bigint | null;
  expiryAt: Date;
  openedExpiryAt: Date | null;
  receivedAt: Date;
  status: string;
  qcStatus: string;
  zoneBlocked: number | boolean;
  version: number | string;
};

const int = (value: number | string | bigint | null | undefined) => Math.trunc(Number(value ?? 0));

export function toStockLot(row: StockLotRow) {
  return StockLot.from({
    stockLineId: row.stockLineId,
    lotId: row.lotId,
    materialId: row.materialId,
    materialSku: row.materialSku,
    materialName: row.materialName,
    displayUnit: row.displayUnit,
    lotNumber: row.lotNumber,
    containerId: row.containerId,
    containerCode: row.containerCode,
    zoneId: row.zoneId,
    zoneNumber: int(row.zoneNumber),
    qrZoneCode: row.qrZoneCode,
    quantityUnits: int(row.quantityUnits),
    // Pick reservations and transfer holds both make units untouchable, so the
    // domain sees a single reserved figure.
    reservedUnits: int(row.reservedUnits) + int(row.transferHoldUnits),
    expiryAt: row.expiryAt,
    openedExpiryAt: row.openedExpiryAt,
    receivedAt: row.receivedAt,
    status: row.status as LotStatus,
    qcStatus: row.qcStatus as LotQcStatus,
    zoneBlocked: Boolean(Number(row.zoneBlocked)),
    version: int(row.version),
  });
}
