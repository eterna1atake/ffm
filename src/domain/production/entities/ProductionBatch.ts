import { DomainError } from "../../shared/errors/DomainError";
import { Units } from "../../shared/value-objects/Units";

export type ProductionBatchStatus =
  | "PLANNED"
  | "MATERIALS_REQUESTED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "CANCELLED";

export type MaterialIssueStatus = "PENDING" | "PICKING" | "ISSUED" | "PARTIALLY_ISSUED" | "CANCELLED";

export type BomLineProps = {
  id: string;
  materialId: string;
  unitsPerBatch: number;
  requiredUnits: number;
};

export type MaterialIssueProps = {
  id: string;
  bomLineId: string;
  materialId: string;
  requiredUnits: number;
  issuedUnits: number;
  status: MaterialIssueStatus;
  issuedAt: Date | null;
  issuedBy: string | null;
  pickOrderId: string | null;
};

export type ProductionBatchProps = {
  id: string;
  batchNumber: string;
  productSku: string;
  productName: string;
  plannedUnits: number;
  status: ProductionBatchStatus;
  scheduledAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  note: string | null;
  createdBy: string;
  version: number;
  bomLines: BomLineProps[];
  issues: MaterialIssueProps[];
};

/**
 * Aggregate root of production consumption.
 *
 *   PLANNED → MATERIALS_REQUESTED → IN_PROGRESS → COMPLETED
 *        └──────────── CANCELLED ───────────┘
 *
 * The batch owns one MaterialIssue per BOM line; each issue is fulfilled by
 * exactly one pick order. That chain — batch → issue → pick → allocation → lot —
 * is the traceability record a food factory has to be able to produce on demand.
 */
export class ProductionBatch {
  private constructor(private props: ProductionBatchProps) {}

  static rehydrate(props: ProductionBatchProps) {
    return new ProductionBatch(props);
  }

  static create(input: {
    id: string;
    batchNumber: string;
    productSku: string;
    productName: string;
    plannedUnits: number;
    scheduledAt: Date;
    note?: string | null;
    createdBy: string;
    bomLines: BomLineProps[];
  }) {
    const note = input.note?.trim() ?? "";
    if (note.length > 500) throw new DomainError("NOTE_TOO_LONG", "Note cannot exceed 500 characters.");
    return new ProductionBatch({
      id: input.id,
      batchNumber: input.batchNumber,
      productSku: input.productSku.trim().toUpperCase(),
      productName: input.productName.trim(),
      plannedUnits: Units.positive(input.plannedUnits, "plannedUnits").value,
      status: "PLANNED",
      scheduledAt: input.scheduledAt,
      startedAt: null,
      completedAt: null,
      cancelledAt: null,
      note: note || null,
      createdBy: input.createdBy,
      version: 0,
      bomLines: input.bomLines,
      issues: [],
    });
  }

  get id() {
    return this.props.id;
  }
  get batchNumber() {
    return this.props.batchNumber;
  }
  get status() {
    return this.props.status;
  }
  get plannedUnits() {
    return this.props.plannedUnits;
  }
  get version() {
    return this.props.version;
  }
  get bomLines(): readonly BomLineProps[] {
    return this.props.bomLines;
  }
  get issues(): readonly MaterialIssueProps[] {
    return this.props.issues;
  }

  snapshot(): ProductionBatchProps {
    return {
      ...this.props,
      bomLines: this.props.bomLines.map((line) => ({ ...line })),
      issues: this.props.issues.map((issue) => ({ ...issue })),
    };
  }

  /** Creates the pending issues. Idempotent: re-running returns the existing set. */
  requestMaterials(input: { idFor: (bomLineId: string) => string }) {
    if (this.props.status === "CANCELLED" || this.props.status === "COMPLETED") {
      throw new DomainError("INVALID_STATE_TRANSITION", "This batch can no longer request materials.", {
        status: this.props.status,
      });
    }

    const existing = new Map(this.props.issues.map((issue) => [issue.bomLineId, issue]));
    this.props.issues = this.props.bomLines.map(
      (line) =>
        existing.get(line.id) ?? {
          id: input.idFor(line.id),
          bomLineId: line.id,
          materialId: line.materialId,
          requiredUnits: line.requiredUnits,
          issuedUnits: 0,
          status: "PENDING" as MaterialIssueStatus,
          issuedAt: null,
          issuedBy: null,
          pickOrderId: null,
        },
    );
    this.props.status = "MATERIALS_REQUESTED";
    return this;
  }

  attachPickOrder(input: { issueId: string; pickOrderId: string }) {
    const issue = this.requireIssue(input.issueId);
    if (issue.pickOrderId && issue.pickOrderId !== input.pickOrderId) {
      throw new DomainError("INVALID_STATE_TRANSITION", "This material issue already has a pick order.", {
        issueId: issue.id,
        pickOrderId: issue.pickOrderId,
      });
    }
    this.patchIssue(issue.id, { pickOrderId: input.pickOrderId, status: "PICKING" });
    return this;
  }

  /**
   * Records what the pick actually delivered. Short deliveries are recorded as
   * PARTIALLY_ISSUED rather than rejected — the line supervisor decides whether to
   * run with less or raise another pick.
   */
  recordIssue(input: { issueId: string; issuedUnits: number; actorId: string; now: Date }) {
    const issue = this.requireIssue(input.issueId);
    const issued = Units.of(input.issuedUnits, "issuedUnits").value;
    if (issued > issue.requiredUnits) {
      throw new DomainError("OVER_PICK", "Issued quantity exceeds the batch requirement.", {
        issueId: issue.id,
        requiredUnits: issue.requiredUnits,
        issuedUnits: issued,
      });
    }

    this.patchIssue(issue.id, {
      issuedUnits: issued,
      status: issued === 0 ? "PICKING" : issued < issue.requiredUnits ? "PARTIALLY_ISSUED" : "ISSUED",
      issuedAt: issued > 0 ? input.now : null,
      issuedBy: issued > 0 ? input.actorId : null,
    });

    // The line can start as soon as any material has physically arrived.
    if (this.props.status === "MATERIALS_REQUESTED" && this.props.issues.some((item) => item.issuedUnits > 0)) {
      this.props.status = "IN_PROGRESS";
      this.props.startedAt = this.props.startedAt ?? input.now;
    }
    return this;
  }

  complete(now: Date) {
    if (this.props.status !== "IN_PROGRESS") {
      throw new DomainError("INVALID_STATE_TRANSITION", "Only a batch in progress can be completed.", {
        status: this.props.status,
      });
    }
    const outstanding = this.props.issues.filter((issue) => issue.status === "PENDING" || issue.status === "PICKING");
    if (outstanding.length) {
      throw new DomainError("INVALID_STATE_TRANSITION", "Every material issue must be resolved before completion.", {
        outstanding: outstanding.map((issue) => issue.materialId),
      });
    }
    this.props.status = "COMPLETED";
    this.props.completedAt = now;
    return this;
  }

  cancel(now: Date) {
    if (this.props.status === "COMPLETED") {
      throw new DomainError("INVALID_STATE_TRANSITION", "A completed batch cannot be cancelled.");
    }
    this.props.status = "CANCELLED";
    this.props.cancelledAt = now;
    this.props.issues = this.props.issues.map((issue) =>
      issue.status === "PENDING" || issue.status === "PICKING" ? { ...issue, status: "CANCELLED" } : issue,
    );
    return this;
  }

  private requireIssue(issueId: string) {
    const issue = this.props.issues.find((item) => item.id === issueId);
    if (!issue) throw new DomainError("MATERIAL_NOT_FOUND", "Material issue was not found.", { issueId });
    return issue;
  }

  private patchIssue(issueId: string, patch: Partial<MaterialIssueProps>) {
    this.props.issues = this.props.issues.map((issue) => (issue.id === issueId ? { ...issue, ...patch } : issue));
  }
}
