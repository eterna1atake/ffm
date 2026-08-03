import { DomainError } from "../../shared/errors/DomainError";
import { Units } from "../../shared/value-objects/Units";

export type ZoneCapacityProps = {
  zoneId: string;
  containerId: string;
  containerCode: string;
  materialId: string;
  materialSku: string;
  materialName: string;
  packageType: "SACK" | "CARTON";
  displayUnit: string;
  zoneNumber: number;
  qrZoneCode: string;
  capacityUnits: number;
  /** Sum of on-hand units currently stored in the zone. */
  currentUnits: number;
  /** Active, unexpired inbound + transfer holds. */
  reservedUnits: number;
  isActive: boolean;
  isBlocked: boolean;
};

export function packageLabel(packageType: "SACK" | "CARTON", quantity?: number) {
  if (packageType === "CARTON") return quantity === 1 ? "Carton" : "Cartons";
  return quantity === 1 ? "Sack" : "Sacks";
}

/**
 * Remaining capacity of a zone, including soft reservations held by open
 * receiving sessions and transfers. Inbound must never exceed `remaining`.
 */
export class ZoneCapacity {
  constructor(private readonly props: ZoneCapacityProps) {}

  static from(props: ZoneCapacityProps) {
    return new ZoneCapacity(props);
  }

  get zoneId() {
    return this.props.zoneId;
  }
  get materialId() {
    return this.props.materialId;
  }
  get containerId() {
    return this.props.containerId;
  }
  get qrZoneCode() {
    return this.props.qrZoneCode;
  }
  get displayUnit() {
    return this.props.displayUnit;
  }
  get isActive() {
    return this.props.isActive;
  }
  get isBlocked() {
    return this.props.isBlocked;
  }

  get capacity() {
    return Units.of(this.props.capacityUnits, "capacityUnits");
  }
  get current() {
    return Units.of(this.props.currentUnits, "currentUnits");
  }
  get reserved() {
    return Units.of(this.props.reservedUnits, "reservedUnits");
  }

  get remaining() {
    return this.capacity.minusOrZero(this.current).minusOrZero(this.reserved);
  }

  get utilizationPercentage() {
    return this.capacity.isZero()
      ? 0
      : Math.round((this.current.value / this.capacity.value) * 100);
  }

  assertReceivable(requestedUnits: number) {
    const requested = Units.positive(requestedUnits, "quantityUnits");
    if (!this.isActive || this.isBlocked) {
      throw new DomainError("ZONE_NOT_AVAILABLE", undefined, { zoneId: this.zoneId });
    }
    if (this.remaining.isZero()) {
      throw new DomainError("ZONE_FULL", undefined, { zoneId: this.zoneId, zoneCode: this.qrZoneCode });
    }
    if (requested.gt(this.remaining)) {
      const unit = packageLabel(this.props.packageType, this.remaining.value);
      throw new DomainError(
        "ZONE_CAPACITY_EXCEEDED",
        `Cannot receive ${requested.value} ${unit}. ${this.zoneName} has only ${this.remaining.value} ${unit} of remaining capacity.`,
        {
          zoneId: this.zoneId,
          zoneCode: this.qrZoneCode,
          requestedUnits: requested.value,
          remainingUnits: this.remaining.value,
          unit,
        },
      );
    }
  }

  get zoneName() {
    return `Zone ${this.props.qrZoneCode.replace(/^Z/, "")}`;
  }

  toJSON() {
    return {
      ...this.props,
      remainingUnits: this.remaining.value,
      utilizationPercentage: this.utilizationPercentage,
      zoneName: this.zoneName,
    };
  }
}
