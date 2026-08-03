export type StockLineRef = { stockLineId: string; expectedVersion: number };

/**
 * Balance mutations. Every method is version-checked and throws
 * OPTIMISTIC_LOCK_FAILURE when another transaction moved first.
 *
 *   reserve: available -= q, reserved += q
 *   issue:   reserved -= q, onHand  -= q
 *   release: reserved -= q, available += q
 */
export interface IStockWriter {
  /** Creates the zone/lot line when absent. Returns the new balance. */
  receive(input: {
    lotId: string;
    zoneId: string;
    quantityUnits: number;
  }): Promise<{ stockLineId: string; quantityBefore: number; quantityAfter: number; version: number }>;

  reserve(input: StockLineRef & { quantityUnits: number }): Promise<{ version: number }>;

  release(input: StockLineRef & { quantityUnits: number }): Promise<{ version: number }>;

  issue(input: StockLineRef & { quantityUnits: number }): Promise<{
    quantityBefore: number;
    quantityAfter: number;
    version: number;
  }>;

  /**
   * Removes units that were never reserved — QC rejection, return to supplier,
   * disposal, negative count adjustment. Guarded so it can never eat into units
   * another process has reserved.
   */
  writeOff(input: StockLineRef & { quantityUnits: number }): Promise<{
    quantityBefore: number;
    quantityAfter: number;
    version: number;
  }>;

  /** Positive count adjustment. Used by cycle count only. */
  writeOn(input: StockLineRef & { quantityUnits: number }): Promise<{
    quantityBefore: number;
    quantityAfter: number;
    version: number;
  }>;

  setLotStatus(input: {
    lotId: string;
    status: string;
    qcStatus?: string;
    qcCompletedAt?: Date | null;
    expectedVersion?: number;
  }): Promise<{ version: number }>;
}
