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

/** A ledger row joined with the names an operator recognises. */
export type LedgerHistoryEntry = {
  transactionNumber: string;
  transactionType: InventoryTransactionType;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  lotId: string;
  lotNumber: string;
  containerCode: string;
  qrZoneCode: string | null;
  quantityUnits: number;
  quantityBefore: number;
  quantityAfter: number;
  reason: string | null;
  referenceType: string;
  referenceId: string;
  performedBy: string;
  performedAt: Date;
};

/** Append-only stock ledger. One row per balance change, no updates, no deletes. */
export interface IInventoryLedger {
  append(entry: LedgerEntry): Promise<{ transactionNumber: string }>;

  /**
   * Removal history. The ledger is the only record of stock that left the
   * building this way, so this is what the audit report reads.
   */
  listRemovals(query?: { limit?: number; search?: string }): Promise<LedgerHistoryEntry[]>;

  /** Raw movements since `from`, for the dashboard's activity trend. */
  listSince(query: {
    from: Date;
    types?: InventoryTransactionType[];
  }): Promise<{ transactionType: InventoryTransactionType; quantityUnits: number; performedAt: Date }[]>;
}
