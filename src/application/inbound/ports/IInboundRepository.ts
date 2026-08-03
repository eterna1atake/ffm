import type { ReceivingSession, ReceivingSessionProps } from "../../../domain/inbound/entities/ReceivingSession";

export type PersistedReceipt = {
  id: string;
  receiptNumber: string;
  status: "COMPLETED" | "CANCELLED";
  materialId: string;
  zoneId: string;
  supplierName: string | null;
  supplierLotNumber: string | null;
  expiryAt: Date | null;
  quantityUnits: number | null;
  unit: string;
  remark: string | null;
  locationSnapshot: unknown;
  receivedAt: Date;
  receivedBy: string;
  completedAt: Date | null;
};

export interface IInboundRepository {
  /**
   * Inserts the session. The `activeKey = userId` unique index is what actually
   * enforces "one open session per user"; implementations must translate the
   * unique violation into RECEIPT_IN_PROGRESS.
   */
  createSession(session: ReceivingSession): Promise<void>;

  findSessionById(id: string, options?: { lock?: boolean }): Promise<ReceivingSession | null>;

  findActiveSessionByUser(userId: string): Promise<ReceivingSession | null>;

  /** Version-checked update. Throws OPTIMISTIC_LOCK_FAILURE on mismatch. */
  saveSession(session: ReceivingSession, expectedVersion: number): Promise<void>;

  /** Terminates the session and links it to its outcome receipt, atomically. */
  closeSession(input: {
    session: ReceivingSessionProps;
    expectedVersion: number;
    outcomeReceiptId: string;
  }): Promise<void>;

  upsertLot(input: {
    materialId: string;
    lotNumber: string;
    supplierName: string | null;
    expiryAt: Date;
    receivedAt: Date;
  }): Promise<{ lotId: string; created: boolean; version: number }>;

  createReceipt(input: {
    id: string;
    receiptNumber: string;
    status: "COMPLETED" | "CANCELLED";
    materialId: string;
    zoneId: string;
    supplierName: string | null;
    supplierLotNumber: string | null;
    expiryAt: Date | null;
    quantityUnits: number | null;
    unit: string;
    remark: string | null;
    locationSnapshot: unknown;
    receivedAt: Date;
    receivedBy: string;
    completedAt: Date;
    idempotencyKey: string;
    line?: { lotId: string; supplierLotNumber: string; expiryAt: Date; quantityUnits: number; unit: string } | null;
  }): Promise<PersistedReceipt>;

  findReceiptById(id: string): Promise<PersistedReceipt | null>;

  listReceipts(input?: { limit?: number }): Promise<PersistedReceipt[]>;

  /** Capacity hold for an open session. */
  holdZoneCapacity(input: {
    sessionId: string;
    zoneId: string;
    reservedUnits: number;
    reservedBy: string;
    expiresAt: Date;
  }): Promise<void>;

  updateZoneHold(input: { sessionId: string; reservedUnits: number }): Promise<void>;

  releaseZoneHold(input: { sessionId: string; now: Date }): Promise<void>;

  findActiveZoneHold(input: { sessionId: string; now: Date }): Promise<{ id: string; reservedUnits: number } | null>;

  /**
   * Closes sessions whose capacity hold has lapsed and frees the space.
   * Run by the reservation cron — an operator who walked away must not hold a zone
   * hostage. Returns what was closed for the audit trail.
   */
  expireStaleSessions(input: { now: Date; limit?: number }): Promise<{ sessionId: string; zoneId: string }[]>;
}
