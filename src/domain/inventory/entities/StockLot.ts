import { Units } from "../../shared/value-objects/Units";

export type LotStatus =
  | "PENDING_QC"
  | "QC_IN_PROGRESS"
  | "RETEST_REQUIRED"
  | "READY_PICK"
  | "QC_REJECTED"
  | "RETURN_PENDING"
  | "RETURN_READY"
  | "RETURNED"
  | "REMOVAL_PENDING"
  | "REMOVED"
  | "DISPOSAL_PENDING"
  | "DISPOSED"
  | "QUARANTINE"
  | "BLOCKED"
  | "EXPIRED"
  | "CONSUMED";

export type LotQcStatus = "PENDING" | "IN_INSPECTION" | "PASSED" | "PARTIALLY_PASSED" | "REJECTED" | "RETEST_REQUIRED";

export type StockLotProps = {
  /** LotStockLine id — the addressable balance being allocated. */
  stockLineId: string;
  lotId: string;
  materialId: string;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  lotNumber: string;
  containerId: string;
  containerCode: string;
  zoneId: string;
  zoneNumber: number;
  qrZoneCode: string;
  quantityUnits: number;
  /** Includes pick reservations and any active transfer hold on this line. */
  reservedUnits: number;
  expiryAt: Date;
  openedExpiryAt: Date | null;
  receivedAt: Date;
  status: LotStatus;
  qcStatus: LotQcStatus;
  zoneBlocked: boolean;
  version: number;
};

/**
 * A single lot balance in a single zone — the unit the FEFO planner allocates from.
 * Immutable read model: mutation goes through the repositories, not this entity.
 */
export class StockLot {
  constructor(private readonly props: StockLotProps) {}

  static from(props: StockLotProps) {
    return new StockLot(props);
  }

  get stockLineId() {
    return this.props.stockLineId;
  }
  get lotId() {
    return this.props.lotId;
  }
  get materialId() {
    return this.props.materialId;
  }
  get materialSku() {
    return this.props.materialSku;
  }
  get materialName() {
    return this.props.materialName;
  }
  get displayUnit() {
    return this.props.displayUnit;
  }
  get lotNumber() {
    return this.props.lotNumber;
  }
  get containerId() {
    return this.props.containerId;
  }
  get containerCode() {
    return this.props.containerCode;
  }
  get zoneId() {
    return this.props.zoneId;
  }
  get zoneNumber() {
    return this.props.zoneNumber;
  }
  get qrZoneCode() {
    return this.props.qrZoneCode;
  }
  get status() {
    return this.props.status;
  }
  get qcStatus() {
    return this.props.qcStatus;
  }
  get receivedAt() {
    return this.props.receivedAt;
  }
  get zoneBlocked() {
    return this.props.zoneBlocked;
  }
  get version() {
    return this.props.version;
  }

  get onHand() {
    return Units.of(this.props.quantityUnits, "quantityUnits");
  }

  get reserved() {
    return Units.of(this.props.reservedUnits, "reservedUnits");
  }

  /** Free-to-allocate balance. Never negative. */
  get available() {
    return this.onHand.minusOrZero(this.reserved);
  }

  /** Opening a package shortens shelf life; the opened date then governs FEFO. */
  get effectiveExpiry() {
    return this.props.openedExpiryAt ?? this.props.expiryAt;
  }

  get expiryAt() {
    return this.props.expiryAt;
  }

  toJSON() {
    return {
      ...this.props,
      availableUnits: this.available.value,
      effectiveExpiry: this.effectiveExpiry,
    };
  }
}
