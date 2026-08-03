import type { StockTransfer, StockTransferProps } from "../../../domain/transfer/entities/StockTransfer";

export type TransferReservationType = "SOURCE_QUANTITY" | "DESTINATION_CAPACITY";

export type TransferListItem = {
  id: string;
  transferNumber: string;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  quantityUnits: number;
  status: string;
  sourceZone: string | null;
  destinationZone: string | null;
  lotNumber: string | null;
  createdBy: string;
  createdAt: Date;
  confirmedAt: Date | null;
  reservationExpiresAt: Date | null;
};

export interface ITransferRepository {
  create(transfer: StockTransfer, input: { idempotencyKey: string }): Promise<void>;

  findByIdempotencyKey(key: string): Promise<StockTransfer | null>;

  findById(id: string, options?: { lock?: boolean }): Promise<StockTransfer | null>;

  save(transfer: StockTransfer, expectedVersion: number): Promise<void>;

  list(query?: { status?: string[]; limit?: number }): Promise<TransferListItem[]>;

  /**
   * Upserts the two holds of a transfer (source quantity, destination capacity).
   * Unique on `(transferId, type)` so re-reserving replaces rather than stacks.
   */
  putReservation(input: {
    transferId: string;
    type: TransferReservationType;
    zoneId: string;
    stockLineId?: string | null;
    quantityUnits: number;
    expiresAt: Date;
  }): Promise<void>;

  closeReservations(input: { transferId: string; status: "CONSUMED" | "RELEASED" | "EXPIRED" }): Promise<void>;

  /** Transfers whose reservation window has passed — the expiry cron's work list. */
  findExpiredReservations(input: { now: Date; limit?: number }): Promise<StockTransferProps[]>;
}
