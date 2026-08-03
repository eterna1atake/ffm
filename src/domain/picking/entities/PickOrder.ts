import { DomainError } from "../../shared/errors/DomainError";
import { Units } from "../../shared/value-objects/Units";
import type { LocationQr } from "../../shared/value-objects/LocationQr";
import type { FefoPlan } from "../../inventory/services/FefoAllocator";

export type PickOrderStatus =
  | "DRAFT"
  | "PLANNED"
  | "RESERVED"
  | "IN_PROGRESS"
  | "COMPLETED"
  | "PARTIALLY_PICKED"
  | "CANCELLED"
  | "EXCEPTION";

export type PickAllocationStatus =
  | "PLANNED"
  | "RESERVED"
  | "IN_PROGRESS"
  | "PICKED"
  | "SHORT_PICKED"
  | "CANCELLED";

export type PickAllocationProps = {
  id: string;
  sequence: number;
  stockLineId: string;
  lotId: string;
  zoneId: string;
  /** Denormalised for the scan screen and the verification guards. */
  lotNumber: string;
  containerId: string;
  containerCode: string;
  materialSku: string;
  qrZoneCode: string;
  zoneNumber: number;
  plannedUnits: number;
  pickedUnits: number;
  status: PickAllocationStatus;
  locationVerified: boolean;
  lotVerified: boolean;
  effectiveExpiry: Date;
  shortPickReason: string | null;
  confirmedAt: Date | null;
};

export type PickOrderProps = {
  id: string;
  pickNumber: string;
  materialId: string;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  destination: string;
  requestedUnits: number;
  allocatedUnits: number;
  pickedUnits: number;
  shortageUnits: number;
  status: PickOrderStatus;
  requestedBy: string;
  note: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
  cancelledReason: string | null;
  version: number;
  allocations: PickAllocationProps[];
};

const TERMINAL_ALLOCATION: PickAllocationStatus[] = ["PICKED", "SHORT_PICKED", "CANCELLED"];
const CLOSED_ORDER: PickOrderStatus[] = ["COMPLETED", "PARTIALLY_PICKED", "CANCELLED"];

/**
 * Aggregate root of FEFO picking.
 *
 *   DRAFT → PLANNED → RESERVED → IN_PROGRESS → COMPLETED | PARTIALLY_PICKED
 *              └→ EXCEPTION (shortage)            └→ CANCELLED
 *
 * The allocation list *is* the FEFO instruction: it must be worked in `sequence`
 * order, and each line needs its zone scanned and its lot typed before the picker
 * can confirm a quantity. Those guards live here, not in the route handler.
 */
export class PickOrder {
  private constructor(private props: PickOrderProps) {}

  static rehydrate(props: PickOrderProps) {
    return new PickOrder(props);
  }

  static create(input: {
    id: string;
    pickNumber: string;
    materialId: string;
    materialSku: string;
    materialName: string;
    displayUnit: string;
    requestedUnits: number;
    requestedBy: string;
    note?: string | null;
    destination?: string;
  }) {
    const note = input.note?.trim() ?? "";
    if (note.length > 500) {
      throw new DomainError("NOTE_TOO_LONG", "Note cannot exceed 500 characters.", { field: "note" });
    }
    return new PickOrder({
      id: input.id,
      pickNumber: input.pickNumber,
      materialId: input.materialId,
      materialSku: input.materialSku,
      materialName: input.materialName,
      displayUnit: input.displayUnit,
      destination: input.destination ?? "Production Area",
      requestedUnits: Units.positive(input.requestedUnits, "requestedUnits").value,
      allocatedUnits: 0,
      pickedUnits: 0,
      shortageUnits: 0,
      status: "DRAFT",
      requestedBy: input.requestedBy,
      note: note || null,
      startedAt: null,
      completedAt: null,
      cancelledAt: null,
      cancelledReason: null,
      version: 0,
      allocations: [],
    });
  }

  get id() {
    return this.props.id;
  }
  get pickNumber() {
    return this.props.pickNumber;
  }
  get materialId() {
    return this.props.materialId;
  }
  get displayUnit() {
    return this.props.displayUnit;
  }
  get status() {
    return this.props.status;
  }
  get requestedUnits() {
    return this.props.requestedUnits;
  }
  get pickedUnits() {
    return this.props.pickedUnits;
  }
  get shortageUnits() {
    return this.props.shortageUnits;
  }
  get requestedBy() {
    return this.props.requestedBy;
  }
  get version() {
    return this.props.version;
  }
  get allocations(): readonly PickAllocationProps[] {
    return this.props.allocations;
  }
  get isClosed() {
    return CLOSED_ORDER.includes(this.props.status);
  }

  snapshot(): PickOrderProps {
    return { ...this.props, allocations: this.props.allocations.map((line) => ({ ...line })) };
  }

  private assertOpen() {
    if (this.isClosed) {
      throw new DomainError("INVALID_STATE_TRANSITION", "This pick order can no longer be changed.", {
        status: this.props.status,
      });
    }
  }

  /**
   * Replaces the plan for the not-yet-picked remainder. Already picked lines are
   * kept — replanning after a short pick must not lose history.
   */
  applyPlan(input: {
    plan: FefoPlan;
    lines: Omit<PickAllocationProps, "id" | "sequence" | "pickedUnits" | "status" | "locationVerified" | "lotVerified" | "shortPickReason" | "confirmedAt">[];
    idFor: (index: number) => string;
  }) {
    this.assertOpen();
    if (this.props.status === "IN_PROGRESS" || this.props.status === "RESERVED") {
      // Replanning mid-execution is allowed only for the untouched tail.
      const touched = this.props.allocations.some((line) => line.locationVerified || line.lotVerified);
      if (touched && this.currentAllocation()) {
        throw new DomainError("FEFO_PLAN_STALE", "Finish or release the current lot before replanning.", {
          pickOrderId: this.props.id,
        });
      }
    }

    const done = this.props.allocations.filter((line) => TERMINAL_ALLOCATION.includes(line.status));
    const fresh = input.lines.map((line, index) => ({
      ...line,
      id: input.idFor(index),
      sequence: done.length + index + 1,
      pickedUnits: 0,
      status: "PLANNED" as PickAllocationStatus,
      locationVerified: false,
      lotVerified: false,
      shortPickReason: null,
      confirmedAt: null,
    }));

    this.props.allocations = [...done, ...fresh];
    this.props.allocatedUnits = this.props.pickedUnits + input.plan.allocatedUnits;
    this.props.shortageUnits = input.plan.shortageUnits;
    this.props.status = input.plan.shortageUnits > 0 ? "EXCEPTION" : "PLANNED";
    return this;
  }

  /** Units still to be planned after what has already been picked. */
  outstandingUnits() {
    return Math.max(this.props.requestedUnits - this.props.pickedUnits, 0);
  }

  markReserved() {
    if (this.props.status === "RESERVED") return this;
    if (this.props.status !== "PLANNED") {
      throw new DomainError(
        this.props.shortageUnits > 0 ? "INSUFFICIENT_STOCK" : "INVALID_STATE_TRANSITION",
        this.props.shortageUnits > 0
          ? `Only ${this.props.allocatedUnits} ${this.props.displayUnit} of QC-approved stock are available.`
          : "Generate a complete FEFO plan before reserving.",
        { status: this.props.status, shortageUnits: this.props.shortageUnits },
      );
    }
    this.props.allocations = this.props.allocations.map((line) =>
      line.status === "PLANNED" ? { ...line, status: "RESERVED" } : line,
    );
    this.props.status = "RESERVED";
    return this;
  }

  start(now: Date) {
    if (!["RESERVED", "IN_PROGRESS"].includes(this.props.status)) {
      throw new DomainError("INVALID_STATE_TRANSITION", "Reserve the pick before starting execution.", {
        status: this.props.status,
      });
    }
    this.props.status = "IN_PROGRESS";
    this.props.startedAt = this.props.startedAt ?? now;
    this.props.allocations = this.props.allocations.map((line) =>
      line.status === "RESERVED" ? { ...line, status: "IN_PROGRESS" } : line,
    );
    return this;
  }

  /** The one line the picker is allowed to work on right now. */
  currentAllocation() {
    return this.props.allocations.find((line) => !TERMINAL_ALLOCATION.includes(line.status));
  }

  private requireCurrent(allocationId: string) {
    const current = this.currentAllocation();
    if (!current) {
      throw new DomainError("INVALID_STATE_TRANSITION", "There is no open allocation on this pick.", {
        pickOrderId: this.props.id,
      });
    }
    if (current.id !== allocationId) {
      throw new DomainError("FEFO_SEQUENCE_ERROR", undefined, {
        expectedAllocationId: current.id,
        expectedLotNumber: current.lotNumber,
        submittedAllocationId: allocationId,
      });
    }
    return current;
  }

  verifyLocation(allocationId: string, scanned: LocationQr) {
    if (this.props.status !== "IN_PROGRESS") {
      throw new DomainError("INVALID_STATE_TRANSITION", "Start the pick before scanning a location.", {
        status: this.props.status,
      });
    }
    const current = this.requireCurrent(allocationId);
    const matches =
      scanned.materialSku === current.materialSku &&
      scanned.containerCode === current.containerCode &&
      scanned.qrZoneCode === current.qrZoneCode;
    if (!matches) {
      throw new DomainError(
        "WRONG_LOCATION",
        `Wrong zone. Go to ${current.containerCode} · Zone ${current.qrZoneCode.replace(/^Z/, "")} and scan again.`,
        {
          expected: { containerCode: current.containerCode, qrZoneCode: current.qrZoneCode },
          scanned: { containerCode: scanned.containerCode, qrZoneCode: scanned.qrZoneCode },
        },
      );
    }
    this.updateAllocation(current.id, { locationVerified: true, status: "IN_PROGRESS" });
    return this.allocation(current.id);
  }

  verifyLot(allocationId: string, lotNumber: string) {
    const current = this.requireCurrent(allocationId);
    if (!current.locationVerified) {
      throw new DomainError("ZONE_VERIFICATION_REQUIRED", undefined, { allocationId });
    }
    const normalized = lotNumber.trim().toUpperCase();
    if (normalized !== current.lotNumber.toUpperCase()) {
      throw new DomainError("WRONG_LOT", `Wrong lot. Pick lot ${current.lotNumber} first.`, {
        expectedLotNumber: current.lotNumber,
        submitted: normalized,
      });
    }
    this.updateAllocation(current.id, { lotVerified: true });
    return this.allocation(current.id);
  }

  /**
   * Records the physical count for the current line and rolls the order forward.
   * A short pick needs a reason; over-picking is refused outright.
   */
  confirmAllocation(input: { allocationId: string; actualUnits: number; reason?: string | null; now: Date }) {
    const current = this.requireCurrent(input.allocationId);
    if (!current.locationVerified || !current.lotVerified) {
      throw new DomainError("VERIFICATION_REQUIRED", undefined, {
        allocationId: current.id,
        locationVerified: current.locationVerified,
        lotVerified: current.lotVerified,
      });
    }

    const actual = Units.positive(input.actualUnits, "actualUnits").value;
    if (actual > current.plannedUnits) {
      throw new DomainError("OVER_PICK", `Maximum for this lot is ${current.plannedUnits} ${this.props.displayUnit}.`, {
        plannedUnits: current.plannedUnits,
        actualUnits: actual,
      });
    }
    const reason = input.reason?.trim() ?? "";
    if (actual < current.plannedUnits && !reason) {
      throw new DomainError("SHORT_PICK_REASON_REQUIRED", undefined, {
        plannedUnits: current.plannedUnits,
        actualUnits: actual,
      });
    }

    this.updateAllocation(current.id, {
      pickedUnits: actual,
      status: actual < current.plannedUnits ? "SHORT_PICKED" : "PICKED",
      shortPickReason: actual < current.plannedUnits ? reason : null,
      confirmedAt: input.now,
    });

    this.props.pickedUnits += actual;
    const allDone = this.props.allocations.every((line) => TERMINAL_ALLOCATION.includes(line.status));
    if (allDone) {
      this.props.status = this.props.pickedUnits < this.props.requestedUnits ? "PARTIALLY_PICKED" : "COMPLETED";
      this.props.completedAt = input.now;
      this.props.shortageUnits = Math.max(this.props.requestedUnits - this.props.pickedUnits, 0);
    } else {
      this.props.status = "IN_PROGRESS";
    }

    return { allocation: this.allocation(current.id), released: current.plannedUnits - actual };
  }

  cancel(input: { reason?: string | null; now: Date }) {
    if (this.props.status === "COMPLETED") {
      throw new DomainError("INVALID_STATE_TRANSITION", "A completed pick cannot be cancelled.", {
        status: this.props.status,
      });
    }
    if (this.props.status === "CANCELLED") return this;

    this.props.allocations = this.props.allocations.map((line) =>
      TERMINAL_ALLOCATION.includes(line.status) ? line : { ...line, status: "CANCELLED" },
    );
    this.props.status = "CANCELLED";
    this.props.cancelledAt = input.now;
    this.props.cancelledReason = input.reason?.trim() || null;
    return this;
  }

  /** Lines still holding a reservation that has to be released. */
  openReservations() {
    return this.props.allocations.filter((line) => ["RESERVED", "IN_PROGRESS"].includes(line.status));
  }

  allocation(allocationId: string) {
    const line = this.props.allocations.find((item) => item.id === allocationId);
    if (!line) throw new DomainError("ALLOCATION_NOT_FOUND", undefined, { allocationId });
    return { ...line };
  }

  private updateAllocation(allocationId: string, patch: Partial<PickAllocationProps>) {
    this.props.allocations = this.props.allocations.map((line) =>
      line.id === allocationId ? { ...line, ...patch } : line,
    );
  }
}
