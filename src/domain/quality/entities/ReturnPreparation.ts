import { DomainError } from "../../shared/errors/DomainError";
import { Units } from "../../shared/value-objects/Units";

export type ReturnPreparationStatus = "RETURN_PENDING" | "RETURN_READY" | "RETURNED";

export type ReturnPreparationProps = {
  id: string;
  returnNumber: string;
  qualityOrderId: string;
  supplierId: string;
  materialId: string;
  lotId: string;
  quantityUnits: number;
  unit: string;
  status: ReturnPreparationStatus;
  failureCategory: string;
  failureReason: string;
  returnZoneId: string | null;
  packageCount: number | null;
  packagingNote: string | null;
  returnNote: string | null;
  supplierReference: string | null;
  pickupDate: Date | null;
  preparedBy: string | null;
  preparedAt: Date | null;
  returnedBy: string | null;
  returnedAt: Date | null;
};

/**
 * Physical preparation of QC-rejected stock for return to the supplier.
 *
 *   RETURN_PENDING → RETURN_READY → RETURNED
 *
 * Only the RETURNED transition touches inventory; the earlier steps are paperwork
 * and staging, so they stay editable.
 */
export class ReturnPreparation {
  private constructor(private props: ReturnPreparationProps) {}

  static rehydrate(props: ReturnPreparationProps) {
    return new ReturnPreparation(props);
  }

  static create(input: {
    id: string;
    returnNumber: string;
    qualityOrderId: string;
    supplierId: string;
    materialId: string;
    lotId: string;
    quantityUnits: number;
    unit: string;
    failureCategory: string;
    failureReason: string;
  }) {
    return new ReturnPreparation({
      ...input,
      quantityUnits: Units.positive(input.quantityUnits, "quantityUnits").value,
      status: "RETURN_PENDING",
      returnZoneId: null,
      packageCount: null,
      packagingNote: null,
      returnNote: null,
      supplierReference: null,
      pickupDate: null,
      preparedBy: null,
      preparedAt: null,
      returnedBy: null,
      returnedAt: null,
    });
  }

  get id() {
    return this.props.id;
  }
  get status() {
    return this.props.status;
  }
  get lotId() {
    return this.props.lotId;
  }
  get quantityUnits() {
    return this.props.quantityUnits;
  }
  get returnZoneId() {
    return this.props.returnZoneId;
  }

  snapshot(): ReturnPreparationProps {
    return { ...this.props };
  }

  private assertEditable() {
    if (this.props.status !== "RETURN_PENDING") {
      throw new DomainError("INVALID_STATE_TRANSITION", "This return has already progressed and cannot be edited.", {
        status: this.props.status,
      });
    }
  }

  updateDetails(patch: {
    returnZoneId?: string | null;
    packageCount?: number | null;
    packagingNote?: string | null;
    returnNote?: string | null;
    supplierReference?: string | null;
    pickupDate?: Date | null;
  }) {
    this.assertEditable();
    if (patch.returnZoneId !== undefined) this.props.returnZoneId = patch.returnZoneId;
    if (patch.packageCount !== undefined) {
      this.props.packageCount =
        patch.packageCount === null ? null : Units.positive(patch.packageCount, "packageCount").value;
    }
    if (patch.packagingNote !== undefined) this.props.packagingNote = patch.packagingNote?.trim() || null;
    if (patch.returnNote !== undefined) this.props.returnNote = patch.returnNote?.trim() || null;
    if (patch.supplierReference !== undefined) this.props.supplierReference = patch.supplierReference?.trim() || null;
    if (patch.pickupDate !== undefined) this.props.pickupDate = patch.pickupDate;
    return this;
  }

  markReady(input: { actorId: string; now: Date }) {
    this.assertEditable();
    if (!this.props.returnZoneId || !this.props.packageCount) {
      throw new DomainError("VALIDATION_FAILED", "Return location and package count are required.", {
        returnZoneId: this.props.returnZoneId,
        packageCount: this.props.packageCount,
      });
    }
    this.props.status = "RETURN_READY";
    this.props.preparedBy = input.actorId;
    this.props.preparedAt = input.now;
    return this;
  }

  confirmReturned(input: { actorId: string; now: Date }) {
    if (this.props.status !== "RETURN_READY") {
      throw new DomainError("INVALID_STATE_TRANSITION", "Mark the return ready before confirming it.", {
        status: this.props.status,
      });
    }
    this.props.status = "RETURNED";
    this.props.returnedBy = input.actorId;
    this.props.returnedAt = input.now;
    return this;
  }
}
