import type { QualityOrder } from "../../../domain/quality/entities/QualityOrder";
import type { ReturnPreparation } from "../../../domain/quality/entities/ReturnPreparation";
import type {
  InspectionResultInput,
  InspectionTestDefinition,
} from "../../../domain/quality/value-objects/InspectionResult";

export type QualityTemplate = {
  id: string;
  code: string;
  name: string;
  version: number;
  tests: InspectionTestDefinition[];
};

export type QualityLotStockLine = {
  stockLineId: string;
  zoneId: string;
  zoneNumber: number;
  qrZoneCode: string;
  containerId: string;
  containerCode: string;
  quantityUnits: number;
  reservedUnits: number;
  version: number;
};

export type QualityOrderView = {
  order: ReturnType<QualityOrder["snapshot"]>;
  template: QualityTemplate;
  results: (InspectionResultInput & { id: string; testedBy: string; testedAt: Date })[];
  attachmentCount: number;
  material: { id: string; sku: string; name: string; displayUnit: string };
  lot: {
    id: string;
    lotNumber: string;
    expiryAt: Date;
    receivedAt: Date;
    status: string;
    qcStatus: string;
    onHandUnits: number;
    reservedUnits: number;
    version: number;
    /** Per-zone balances — QC rejection writes off against these. */
    stockLines: QualityLotStockLine[];
  };
  returnPreparation: ReturnType<ReturnPreparation["snapshot"]> | null;
  receipt: { id: string | null; receiptNumber: string | null };
};

export type QualityListView = "ALL" | "PENDING" | "PASSED" | "REJECTED" | "EXPIRED";

export type QualityListQuery = {
  view?: QualityListView;
  search?: string;
  containerCode?: string;
  zoneNumber?: number;
  limit?: number;
};

export type QualityListItem = {
  id: string;
  qcNumber: string;
  status: string;
  priority: string;
  assignedTo: string | null;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  lotNumber: string;
  expiryAt: Date;
  receivedAt: Date;
  onHandUnits: number;
  containerCode: string | null;
  zoneNumber: number | null;
  lotStatus: string;
  finalResult: string | null;
  completedAt: Date | null;
  updatedAt: Date;
  returnStatus: string | null;
};

export interface IQualityRepository {
  /** Returns the active template for a material, provisioning the default when absent. */
  ensureTemplateForMaterial(materialId: string): Promise<QualityTemplate>;

  create(
    order: QualityOrder,
    input: {
      idempotencyKey: string;
      createdBy: string;
      receiptId?: string | null;
      receiptNumber?: string | null;
      receiptLineId?: string | null;
    },
  ): Promise<void>;

  findByIdempotencyKey(key: string): Promise<QualityOrder | null>;

  findById(id: string, options?: { lock?: boolean }): Promise<QualityOrder | null>;

  /** Full read model for the detail screen and for pass/fail validation. */
  findViewById(id: string, options?: { lock?: boolean }): Promise<QualityOrderView | null>;

  list(query: QualityListQuery): Promise<QualityListItem[]>;

  /** Open orders for the lots currently held in a zone — the QC scan screen. */
  listByZone(zoneId: string): Promise<QualityListItem[]>;

  save(order: QualityOrder, expectedVersion: number): Promise<void>;

  upsertResults(input: {
    qualityOrderId: string;
    results: InspectionResultInput[];
    testedBy: string;
    testedAt: Date;
  }): Promise<void>;

  addAttachments(input: {
    qualityOrderId: string;
    uploadedBy: string;
    files: { fileName: string; fileType: string; fileSize: number; storageKey: string; testResultId?: string | null }[];
  }): Promise<void>;

  createReturn(preparation: ReturnPreparation, input: { idempotencyKey: string }): Promise<void>;

  findReturnById(id: string, options?: { lock?: boolean }): Promise<ReturnPreparation | null>;

  findReturnByQualityOrderId(qualityOrderId: string): Promise<ReturnPreparation | null>;

  saveReturn(preparation: ReturnPreparation): Promise<void>;

  listReturns(query?: { search?: string; status?: string; limit?: number }): Promise<
    ReturnType<ReturnPreparation["snapshot"]>[]
  >;

  auditTrail(input: { entity: string; entityId: string }): Promise<
    { action: string; actorId: string; actorRole: string | null; details: unknown; createdAt: Date }[]
  >;
}
