export type InventoryTransactionType =
  | "RECEIPT"
  | "ISSUE"
  | "TRANSFER"
  | "ADJUSTMENT"
  | "QC_RELEASE"
  | "QC_REJECT"
  | "REMOVAL"
  | "RETURN_TO_SUPPLIER";

export type LedgerEntry = {
  transactionType: InventoryTransactionType;
  materialId: string;
  lotId: string;
  containerId: string;
  sourceZoneId?: string | null;
  destinationZoneId?: string | null;
  quantityUnits: number;
  quantityBefore: number;
  quantityAfter: number;
  referenceType: string;
  referenceId: string;
  reason?: string | null;
  performedBy: string;
  /** Makes ledger writes safe to retry within a replayed request. */
  idempotencyKey: string;
};

/** Append-only stock ledger. One row per balance change, no updates, no deletes. */
export interface IInventoryLedger {
  append(entry: LedgerEntry): Promise<{ transactionNumber: string }>;
}
