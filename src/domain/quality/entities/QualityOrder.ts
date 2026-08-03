import { DomainError } from "../../shared/errors/DomainError";
import { Units } from "../../shared/value-objects/Units";

export type QualityOrderStatus =
  | "WAITING_FOR_QC"
  | "IN_INSPECTION"
  | "PARTIALLY_PASSED"
  | "RETEST_REQUIRED"
  | "PASSED"
  | "FAILED"
  | "CANCELLED";

export type QualityFinalResult = "PASS" | "FAIL" | "RETEST";

export type QualityDecision = "PASS" | "PARTIAL_PASS" | "REJECT";

export type QualityOrderProps = {
  id: string;
  qcNumber: string;
  materialId: string;
  lotId: string;
  supplierId: string;
  inspectionTemplateId: string;
  inspectionTemplateVersion: number;
  status: QualityOrderStatus;
  priority: string;
  assignedTo: string | null;
  confirmedLotNumber: string | null;
  inspectedUnits: number | null;
  passedUnits: number | null;
  rejectedUnits: number | null;
  finalResult: QualityFinalResult | null;
  failureCategory: string | null;
  failureReason: string | null;
  resultNote: string | null;
  retestReason: string | null;
  retestDueAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelledBy: string | null;
  cancelledReason: string | null;
  inspectedBy: string | null;
  version: number;
};

export type QuantitySplit = { inspectedUnits: number; passedUnits: number; rejectedUnits: number };

const TERMINAL: QualityOrderStatus[] = ["PASSED", "FAILED", "CANCELLED"];

/**
 * Aggregate root of the QC flow.
 *
 *   WAITING_FOR_QC → IN_INSPECTION → PASSED | PARTIALLY_PASSED | FAILED
 *                          ├→ RETEST_REQUIRED → IN_INSPECTION
 *                          └→ CANCELLED
 *   PASSED | PARTIALLY_PASSED | FAILED | CANCELLED → (supervisor reopen) → IN_INSPECTION
 *
 * The lot's inventory status is derived from the verdict — see `lotOutcome()` —
 * so QC is the only thing that can make stock FEFO ready.
 */
export class QualityOrder {
  private constructor(private props: QualityOrderProps) {}

  static rehydrate(props: QualityOrderProps) {
    return new QualityOrder(props);
  }

  static create(input: {
    id: string;
    qcNumber: string;
    materialId: string;
    lotId: string;
    supplierId: string;
    inspectionTemplateId: string;
    inspectionTemplateVersion: number;
    priority?: string;
  }) {
    return new QualityOrder({
      ...input,
      status: "WAITING_FOR_QC",
      priority: input.priority ?? "NORMAL",
      assignedTo: null,
      confirmedLotNumber: null,
      inspectedUnits: null,
      passedUnits: null,
      rejectedUnits: null,
      finalResult: null,
      failureCategory: null,
      failureReason: null,
      resultNote: null,
      retestReason: null,
      retestDueAt: null,
      startedAt: null,
      completedAt: null,
      cancelledAt: null,
      cancelledBy: null,
      cancelledReason: null,
      inspectedBy: null,
      version: 0,
    });
  }

  get id() {
    return this.props.id;
  }
  get qcNumber() {
    return this.props.qcNumber;
  }
  get lotId() {
    return this.props.lotId;
  }
  get materialId() {
    return this.props.materialId;
  }
  get status() {
    return this.props.status;
  }
  get version() {
    return this.props.version;
  }
  get assignedTo() {
    return this.props.assignedTo;
  }
  get finalResult() {
    return this.props.finalResult;
  }
  get isTerminal() {
    return TERMINAL.includes(this.props.status);
  }

  snapshot(): QualityOrderProps {
    return { ...this.props };
  }

  assertVersion(expected: number | undefined) {
    if (expected !== undefined && expected !== this.props.version) {
      throw new DomainError("OPTIMISTIC_LOCK_FAILURE", "This QC order changed. Reload it before saving.", {
        expected,
        actual: this.props.version,
      });
    }
  }

  assign(inspectorId: string) {
    if (this.isTerminal) {
      throw new DomainError("QC_ORDER_STATUS_CONFLICT", "Completed QC orders cannot be reassigned.", {
        status: this.props.status,
      });
    }
    const assignee = inspectorId.trim();
    if (!assignee) throw new DomainError("VALIDATION_FAILED", "An inspector is required.", { field: "assignedTo" });
    this.props.assignedTo = assignee;
    return this;
  }

  start(input: { actorId: string; assignedTo?: string; confirmedLotNumber?: string; lotNumber: string; now: Date }) {
    if (!["WAITING_FOR_QC", "RETEST_REQUIRED"].includes(this.props.status)) {
      throw new DomainError("QC_ORDER_STATUS_CONFLICT", "This QC order is not waiting for inspection.", {
        status: this.props.status,
      });
    }
    const confirmed = input.confirmedLotNumber?.trim();
    if (confirmed && confirmed.toUpperCase() !== input.lotNumber.toUpperCase()) {
      throw new DomainError("VALIDATION_FAILED", "Lot number does not match the selected stock.", {
        field: "confirmedLotNumber",
      });
    }
    this.props.status = "IN_INSPECTION";
    this.props.assignedTo = input.assignedTo?.trim() || this.props.assignedTo || input.actorId;
    this.props.confirmedLotNumber = confirmed ?? this.props.confirmedLotNumber ?? input.lotNumber;
    this.props.startedAt = this.props.startedAt ?? input.now;
    return this;
  }

  assertInspecting() {
    if (!["IN_INSPECTION", "PARTIALLY_PASSED"].includes(this.props.status)) {
      throw new DomainError("QC_ORDER_STATUS_CONFLICT", "Start the inspection before recording results.", {
        status: this.props.status,
      });
    }
  }

  /**
   * Splits the inspected balance. PASS and REJECT are all-or-nothing against the
   * on-hand balance; PARTIAL_PASS takes the caller's split.
   */
  static splitQuantities(decision: QualityDecision, onHandUnits: number, requested?: Partial<QuantitySplit>): QuantitySplit {
    const total = Units.positive(onHandUnits, "onHandUnits").value;
    if (decision === "PASS") return { inspectedUnits: total, passedUnits: total, rejectedUnits: 0 };
    if (decision === "REJECT") return { inspectedUnits: total, passedUnits: 0, rejectedUnits: total };

    const inspected = Units.positive(requested?.inspectedUnits ?? total, "inspectedUnits").value;
    const passed = Units.of(requested?.passedUnits ?? 0, "passedUnits").value;
    const rejected = Units.of(requested?.rejectedUnits ?? 0, "rejectedUnits").value;

    if (passed + rejected !== inspected) {
      throw new DomainError(
        "VALIDATION_FAILED",
        "Passed quantity plus rejected quantity must equal inspected quantity.",
        { inspected, passed, rejected },
      );
    }
    if (inspected > total) {
      throw new DomainError("VALIDATION_FAILED", "The inspected quantity exceeds the available balance.", {
        inspected,
        onHand: total,
      });
    }
    if (rejected === 0) {
      throw new DomainError("VALIDATION_FAILED", "A partial pass requires a rejected quantity.", { rejected });
    }
    return { inspectedUnits: inspected, passedUnits: passed, rejectedUnits: rejected };
  }

  finalize(input: {
    decision: QualityDecision;
    quantities: QuantitySplit;
    actorId: string;
    now: Date;
    failureCategory?: string;
    failureReason?: string;
    resultNote?: string;
  }) {
    this.assertInspecting();
    if (input.decision !== "PASS") {
      if (!input.failureCategory?.trim() || !input.failureReason?.trim()) {
        throw new DomainError("VALIDATION_FAILED", "Failure category and reason are required.", {
          field: "failureCategory",
        });
      }
      this.props.failureCategory = input.failureCategory.trim();
      this.props.failureReason = input.failureReason.trim();
      this.props.resultNote = input.resultNote?.trim() || null;
    }

    this.props.status =
      input.decision === "PASS" ? "PASSED" : input.decision === "PARTIAL_PASS" ? "PARTIALLY_PASSED" : "FAILED";
    this.props.finalResult = input.decision === "REJECT" ? "FAIL" : "PASS";
    this.props.inspectedUnits = input.quantities.inspectedUnits;
    this.props.passedUnits = input.quantities.passedUnits;
    this.props.rejectedUnits = input.quantities.rejectedUnits;
    this.props.inspectedBy = input.actorId;
    this.props.completedAt = input.now;
    return this;
  }

  requestRetest(input: { reason: string; dueAt: Date; assignedTo?: string; now: Date }) {
    if (this.props.status !== "IN_INSPECTION") {
      throw new DomainError("QC_ORDER_STATUS_CONFLICT", "Only an active inspection can request a retest.", {
        status: this.props.status,
      });
    }
    if (!input.reason.trim()) {
      throw new DomainError("VALIDATION_FAILED", "Retest reason is required.", { field: "retestReason" });
    }
    if (input.dueAt.getTime() <= input.now.getTime()) {
      throw new DomainError("VALIDATION_FAILED", "Retest due date must be in the future.", { field: "retestDueAt" });
    }
    this.props.status = "RETEST_REQUIRED";
    this.props.finalResult = "RETEST";
    this.props.retestReason = input.reason.trim();
    this.props.retestDueAt = input.dueAt;
    if (input.assignedTo?.trim()) this.props.assignedTo = input.assignedTo.trim();
    return this;
  }

  cancel(input: { reason: string; actorId: string; now: Date }) {
    if (!["WAITING_FOR_QC", "IN_INSPECTION", "PARTIALLY_PASSED", "RETEST_REQUIRED"].includes(this.props.status)) {
      throw new DomainError("QC_ORDER_STATUS_CONFLICT", "Only an open QC order can be cancelled.", {
        status: this.props.status,
      });
    }
    if (!input.reason.trim()) {
      throw new DomainError("VALIDATION_FAILED", "A cancellation reason is required.", { field: "cancelledReason" });
    }
    this.props.status = "CANCELLED";
    this.props.cancelledAt = input.now;
    this.props.cancelledBy = input.actorId;
    this.props.cancelledReason = input.reason.trim();
    return this;
  }

  /** Supervisor-only correction path; clears the verdict and reopens inspection. */
  reopen(input: { reason: string }) {
    if (!["PASSED", "PARTIALLY_PASSED", "FAILED", "CANCELLED"].includes(this.props.status)) {
      throw new DomainError("QC_ORDER_STATUS_CONFLICT", "Only a completed QC order can be reopened.", {
        status: this.props.status,
      });
    }
    if (!input.reason.trim()) {
      throw new DomainError("VALIDATION_FAILED", "A reason is required to reopen a QC result.", { field: "reason" });
    }
    this.props.status = "IN_INSPECTION";
    this.props.finalResult = null;
    this.props.completedAt = null;
    this.props.cancelledAt = null;
    this.props.cancelledBy = null;
    this.props.cancelledReason = null;
    this.props.inspectedUnits = null;
    this.props.passedUnits = null;
    this.props.rejectedUnits = null;
    return this;
  }

  /** Inventory disposition implied by the current QC state. */
  lotOutcome(): { status: string; qcStatus: string } {
    switch (this.props.status) {
      case "PASSED":
        return { status: "READY_PICK", qcStatus: "PASSED" };
      case "PARTIALLY_PASSED":
        return { status: "READY_PICK", qcStatus: "PARTIALLY_PASSED" };
      case "FAILED":
        return { status: "QC_REJECTED", qcStatus: "REJECTED" };
      case "IN_INSPECTION":
        return { status: "QC_IN_PROGRESS", qcStatus: "IN_INSPECTION" };
      case "RETEST_REQUIRED":
        return { status: "RETEST_REQUIRED", qcStatus: "RETEST_REQUIRED" };
      default:
        return { status: "PENDING_QC", qcStatus: "PENDING" };
    }
  }
}
