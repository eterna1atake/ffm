import type { StockLot } from "../../../domain/inventory/entities/StockLot";

export type StockQuery = {
  materialId?: string;
  lotId?: string;
  stockLineId?: string;
  zoneId?: string;
  /** Take row locks — required before reserving or issuing. */
  lock?: boolean;
  now?: Date;
};

export interface IStockReader {
  /**
   * Candidate lots for FEFO. Reserved units already include active transfer
   * holds, so the domain only sees one `reservedUnits` number.
   */
  findPickCandidates(query: StockQuery): Promise<StockLot[]>;

  findStockLineById(stockLineId: string, options?: { lock?: boolean }): Promise<StockLot | null>;

  /** Every zone balance of one lot, FEFO-ordered. Ignores disposition. */
  findStockLinesByLot(lotId: string, options?: { lock?: boolean }): Promise<StockLot[]>;
}
