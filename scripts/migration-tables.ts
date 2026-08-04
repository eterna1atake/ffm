/**
 * Copy order for the MySQL → Postgres migration.
 *
 * Sorted so every row's foreign keys already exist when it is inserted:
 * masters first, then inventory, then the documents that reference them.
 * `delegate` is the Prisma client property; `table` is the physical table name.
 */
export const MIGRATION_TABLES = [
  { delegate: "material", table: "Material" },
  { delegate: "container", table: "Container" },
  { delegate: "zone", table: "Zone" },
  { delegate: "locationQrCode", table: "LocationQrCode" },
  { delegate: "lot", table: "Lot" },
  { delegate: "lotStockLine", table: "LotStockLine" },
  // InboundReceipt before ReceivingSession: the session points at its outcome receipt.
  { delegate: "inboundReceipt", table: "InboundReceipt" },
  { delegate: "receivingSession", table: "ReceivingSession" },
  { delegate: "inboundReceiptLine", table: "InboundReceiptLine" },
  { delegate: "zoneReservation", table: "ZoneReservation" },
  { delegate: "inventoryTransaction", table: "InventoryTransaction" },
  { delegate: "scanEvent", table: "ScanEvent" },
  { delegate: "inspectionTemplate", table: "InspectionTemplate" },
  { delegate: "inspectionTestDefinition", table: "InspectionTestDefinition" },
  { delegate: "qualityOrder", table: "QualityOrder" },
  { delegate: "qualityTestResult", table: "QualityTestResult" },
  { delegate: "qualityAttachment", table: "QualityAttachment" },
  { delegate: "returnPreparation", table: "ReturnPreparation" },
  { delegate: "pickOrder", table: "PickOrder" },
  { delegate: "pickAllocation", table: "PickAllocation" },
  { delegate: "stockTransfer", table: "StockTransfer" },
  { delegate: "transferReservation", table: "TransferReservation" },
  { delegate: "user", table: "User" },
  { delegate: "idempotencyRecord", table: "IdempotencyRecord" },
  { delegate: "auditLog", table: "AuditLog" },
] as const;

export type SnapshotFile = {
  exportedAt: string;
  source: string;
  tables: Record<string, Record<string, unknown>[]>;
};

export const DEFAULT_SNAPSHOT_PATH = "prisma/snapshots/mysql-snapshot.json";
