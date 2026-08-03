import type { ProductionBatch } from "../../../domain/production/entities/ProductionBatch";

export type ProductionBatchListItem = {
  id: string;
  batchNumber: string;
  productSku: string;
  productName: string;
  plannedUnits: number;
  status: string;
  scheduledAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  issueCount: number;
  issuedCount: number;
};

/** batch → issue → pick → allocation → lot, resolved in one query. */
export type TraceabilityRow = {
  materialId: string;
  materialSku: string;
  materialName: string;
  requiredUnits: number;
  issuedUnits: number;
  issueStatus: string;
  pickOrderId: string | null;
  pickNumber: string | null;
  pickStatus: string | null;
  lots: {
    lotId: string;
    lotNumber: string;
    supplierName: string | null;
    expiryAt: Date;
    receivedAt: Date;
    pickedUnits: number;
    containerCode: string;
    qrZoneCode: string;
    confirmedAt: Date | null;
  }[];
};

export interface IProductionRepository {
  create(batch: ProductionBatch, input: { idempotencyKey: string }): Promise<void>;

  findByIdempotencyKey(key: string): Promise<ProductionBatch | null>;

  findById(id: string, options?: { lock?: boolean }): Promise<ProductionBatch | null>;

  /** Reverse lookup used when a pick completes: which issue does it satisfy. */
  findByPickOrderId(pickOrderId: string): Promise<ProductionBatch | null>;

  save(batch: ProductionBatch, expectedVersion: number): Promise<void>;

  list(query?: { status?: string[]; limit?: number }): Promise<ProductionBatchListItem[]>;

  traceability(batchId: string): Promise<TraceabilityRow[]>;

  /** Links the pick order to its material issue (one-to-one). */
  linkPickOrder(input: { materialIssueId: string; pickOrderId: string }): Promise<void>;
}
