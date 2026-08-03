import { StockLot, type StockLotProps } from "@/src/domain/inventory/entities/StockLot";

let sequence = 0;

/** Test-only builder. Defaults describe a healthy, FEFO-eligible cocoa lot. */
export function stockLot(overrides: Partial<StockLotProps> = {}) {
  sequence += 1;
  const props: StockLotProps = {
    stockLineId: `line-${sequence}`,
    lotId: `lot-${sequence}`,
    materialId: "cocoa",
    materialSku: "COCOA-POWDER",
    materialName: "Cocoa Powder",
    displayUnit: "Sacks",
    lotNumber: `LOT-${sequence}`,
    containerId: "CNT-01",
    containerCode: "CNT-01",
    zoneId: "zone-cnt-01-a",
    zoneNumber: 1,
    qrZoneCode: "ZA",
    quantityUnits: 10,
    reservedUnits: 0,
    expiryAt: new Date("2026-09-06T23:59:00Z"),
    openedExpiryAt: null,
    receivedAt: new Date("2026-07-01T00:00:00Z"),
    status: "READY_PICK",
    qcStatus: "PASSED",
    zoneBlocked: false,
    version: 0,
    ...overrides,
  };
  return StockLot.from(props);
}
