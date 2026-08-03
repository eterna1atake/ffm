import { DomainError } from "../../shared/errors/DomainError";
import { Units } from "../../shared/value-objects/Units";
import type { ZoneCapacity } from "../../inventory/value-objects/ZoneCapacity";

export type ReceivingStep = "ENTER_DETAILS" | "REVIEW";
export type ReceivingSessionStatus = "ACTIVE" | "COMPLETED" | "CANCELLED";

export type ReceivingZoneStatus = "EMPTY" | "AVAILABLE" | "QC_HOLD" | "MIXED" | "BLOCKED" | "INACTIVE";

export type ReceivingZoneLot = {
  lotNumber: string;
  expiryAt: string;
  quantityUnits: number;
  status: string;
};

/**
 * Snapshot of the scanned location, frozen into the session so the operator's
 * screen cannot silently change under them mid-entry. Capacity numbers are
 * re-read from the database on every mutation and before commit.
 */
export type ReceivingLocation = {
  zoneId: string;
  zoneNumber: number;
  qrZoneCode: string;
  containerId: string;
  containerCode: string;
  materialId: string;
  materialSku: string;
  materialName: string;
  packageType: "SACK" | "CARTON";
  unit: string;
  capacityUnits: number;
  currentUnits: number;
  reservedUnits: number;
  remainingUnits: number;
  status: ReceivingZoneStatus;
  existingLots: ReceivingZoneLot[];
  qrValue: string;
};

export type ReceivingSessionProps = {
  id: string;
  userId: string;
  step: ReceivingStep;
  status: ReceivingSessionStatus;
  location: ReceivingLocation;
  supplierName: string | null;
  supplierLotNumber: string | null;
  expiryAt: Date | null;
  quantityUnits: number | null;
  unit: string;
  note: string | null;
  reservationExpiresAt: Date;
  startedAt: Date;
  endedAt: Date | null;
  version: number;
};

export type ReceivingDetailsPatch = {
  supplierName?: string | null;
  supplierLotNumber?: string | null;
  expiryAt?: Date | null;
  quantityUnits?: number | null;
  note?: string | null;
};

const MAX_SUPPLIER_LENGTH = 150;
const MAX_NOTE_LENGTH = 500;

/**
 * Aggregate root of the receiving flow.
 *
 *   ENTER_DETAILS ⇄ REVIEW → COMPLETED | CANCELLED
 *
 * Every transition lives here; route handlers and use cases never branch on
 * `status` themselves.
 */
export class ReceivingSession {
  private constructor(private props: ReceivingSessionProps) {}

  static rehydrate(props: ReceivingSessionProps) {
    return new ReceivingSession(props);
  }

  static start(input: {
    id: string;
    userId: string;
    location: ReceivingLocation;
    reservationExpiresAt: Date;
    startedAt: Date;
  }) {
    if (input.location.remainingUnits <= 0) {
      throw new DomainError("ZONE_FULL", undefined, { zoneId: input.location.zoneId });
    }
    return new ReceivingSession({
      id: input.id,
      userId: input.userId,
      step: "ENTER_DETAILS",
      status: "ACTIVE",
      location: input.location,
      supplierName: null,
      supplierLotNumber: null,
      expiryAt: null,
      quantityUnits: null,
      unit: input.location.unit,
      note: null,
      reservationExpiresAt: input.reservationExpiresAt,
      startedAt: input.startedAt,
      endedAt: null,
      version: 0,
    });
  }

  get id() {
    return this.props.id;
  }
  get userId() {
    return this.props.userId;
  }
  get step() {
    return this.props.step;
  }
  get status() {
    return this.props.status;
  }
  get location() {
    return this.props.location;
  }
  get supplierName() {
    return this.props.supplierName;
  }
  get supplierLotNumber() {
    return this.props.supplierLotNumber;
  }
  get expiryAt() {
    return this.props.expiryAt;
  }
  get quantityUnits() {
    return this.props.quantityUnits;
  }
  get unit() {
    return this.props.unit;
  }
  get note() {
    return this.props.note;
  }
  get reservationExpiresAt() {
    return this.props.reservationExpiresAt;
  }
  get startedAt() {
    return this.props.startedAt;
  }
  get version() {
    return this.props.version;
  }

  get isActive() {
    return this.props.status === "ACTIVE";
  }

  snapshot(): ReceivingSessionProps {
    return { ...this.props, location: { ...this.props.location } };
  }

  private assertActive() {
    if (!this.isActive) {
      throw new DomainError("RECEIPT_LOCKED", undefined, { sessionId: this.id, status: this.status });
    }
  }

  assertReservationValid(now: Date) {
    if (this.props.reservationExpiresAt.getTime() <= now.getTime()) {
      throw new DomainError("RESERVATION_EXPIRED", undefined, { sessionId: this.id });
    }
  }

  /** Freshly measured capacity replaces the snapshot numbers. */
  refreshCapacity(capacity: ZoneCapacity) {
    this.props.location = {
      ...this.props.location,
      capacityUnits: capacity.capacity.value,
      currentUnits: capacity.current.value,
      reservedUnits: capacity.reserved.value,
      remainingUnits: capacity.remaining.value,
    };
  }

  /** Saving details always returns the operator to the entry step. */
  enterDetails(patch: ReceivingDetailsPatch) {
    this.assertActive();

    if (patch.supplierName !== undefined) {
      const supplier = patch.supplierName?.trim() ?? "";
      if (supplier.length > MAX_SUPPLIER_LENGTH) {
        throw new DomainError("VALIDATION_FAILED", `Supplier name must be ${MAX_SUPPLIER_LENGTH} characters or fewer.`, {
          field: "supplierName",
        });
      }
      this.props.supplierName = supplier || null;
    }
    if (patch.supplierLotNumber !== undefined) {
      this.props.supplierLotNumber = patch.supplierLotNumber?.trim().toUpperCase() || null;
    }
    if (patch.expiryAt !== undefined) {
      this.props.expiryAt = patch.expiryAt;
    }
    if (patch.quantityUnits !== undefined) {
      this.props.quantityUnits =
        patch.quantityUnits === null ? null : Units.positive(patch.quantityUnits, "quantityUnits").value;
    }
    if (patch.note !== undefined) {
      const note = patch.note?.trim() ?? "";
      if (note.length > MAX_NOTE_LENGTH) {
        throw new DomainError("NOTE_TOO_LONG", `Note cannot exceed ${MAX_NOTE_LENGTH} characters.`, { field: "note" });
      }
      this.props.note = note || null;
    }

    this.props.step = "ENTER_DETAILS";
    return this;
  }

  /** Complete-and-valid check used both to advance to REVIEW and to commit. */
  assertReadyToConfirm(capacity: ZoneCapacity) {
    this.assertActive();

    if (!this.props.supplierName?.trim()) throw new DomainError("SUPPLIER_REQUIRED");
    if (!this.props.supplierLotNumber?.trim()) throw new DomainError("LOT_REQUIRED");
    if (!this.props.expiryAt) throw new DomainError("EXPIRY_REQUIRED");
    if (this.props.expiryAt.getTime() <= this.props.startedAt.getTime()) {
      throw new DomainError("EXPIRY_INVALID", undefined, {
        expiryAt: this.props.expiryAt.toISOString(),
        receivedAt: this.props.startedAt.toISOString(),
      });
    }
    if (this.props.quantityUnits === null) throw new DomainError("QUANTITY_INVALID");
    if (this.props.unit !== this.props.location.unit) {
      throw new DomainError("UNIT_MISMATCH", undefined, {
        unit: this.props.unit,
        expected: this.props.location.unit,
      });
    }

    capacity.assertReceivable(this.props.quantityUnits);
    return this;
  }

  moveToReview(capacity: ZoneCapacity) {
    this.assertReadyToConfirm(capacity);
    this.props.step = "REVIEW";
    return this;
  }

  moveToStep(step: ReceivingStep) {
    this.assertActive();
    this.props.step = step;
    return this;
  }

  complete(now: Date) {
    this.assertActive();
    this.props.status = "COMPLETED";
    this.props.endedAt = now;
    return this;
  }

  cancel(now: Date) {
    this.assertActive();
    this.props.status = "CANCELLED";
    this.props.endedAt = now;
    return this;
  }

  /** Values guaranteed present once `assertReadyToConfirm` has passed. */
  confirmedDetails() {
    return {
      supplierName: this.props.supplierName!,
      supplierLotNumber: this.props.supplierLotNumber!,
      expiryAt: this.props.expiryAt!,
      quantityUnits: this.props.quantityUnits!,
      unit: this.props.unit,
      note: this.props.note,
    };
  }
}
