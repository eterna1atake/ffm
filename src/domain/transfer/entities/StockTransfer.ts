import { DomainError } from "../../shared/errors/DomainError";
import { Units } from "../../shared/value-objects/Units";
import type { LocationQr } from "../../shared/value-objects/LocationQr";
import type { ZoneCapacity } from "../../inventory/value-objects/ZoneCapacity";

export type StockTransferStatus =
  | "DRAFT"
  | "SOURCE_VERIFIED"
  | "DESTINATION_VERIFIED"
  | "RESERVED"
  | "READY_TO_CONFIRM"
  | "COMPLETED"
  | "CANCELLED"
  | "RESERVATION_EXPIRED"
  | "EXCEPTION";

export type TransferEndpoint = {
  zoneId: string;
  zoneNumber: number;
  qrZoneCode: string;
  containerId: string;
  containerCode: string;
};

export type TransferSource = TransferEndpoint & {
  stockLineId: string | null;
  lotId: string | null;
  lotNumber: string | null;
};

export type StockTransferProps = {
  id: string;
  transferNumber: string;
  materialId: string;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  quantityUnits: number;
  status: StockTransferStatus;
  reasonCode: string | null;
  note: string | null;
  source: TransferSource | null;
  destination: TransferEndpoint | null;
  lotVerified: boolean;
  reservationExpiresAt: Date | null;
  createdBy: string;
  confirmedBy: string | null;
  confirmedAt: Date | null;
  cancelledReason: string | null;
  version: number;
};

/**
 * Aggregate root of an intra-warehouse move.
 *
 *   DRAFT → SOURCE_VERIFIED → DESTINATION_VERIFIED → RESERVED → READY_TO_CONFIRM → COMPLETED
 *        └────────────────────── CANCELLED ─────────────────────┘
 *                                     └→ RESERVATION_EXPIRED
 *
 * Every step is a physical scan, so the order is not negotiable: you cannot
 * reserve stock you have not stood in front of, and you cannot confirm a move
 * whose lot you have not read off the sack.
 */
export class StockTransfer {
  private constructor(private props: StockTransferProps) {}

  static rehydrate(props: StockTransferProps) {
    return new StockTransfer(props);
  }

  static create(input: {
    id: string;
    transferNumber: string;
    materialId: string;
    materialSku: string;
    materialName: string;
    displayUnit: string;
    quantityUnits: number;
    reasonCode?: string | null;
    note?: string | null;
    createdBy: string;
  }) {
    const note = input.note?.trim() ?? "";
    if (note.length > 500) throw new DomainError("NOTE_TOO_LONG", "Note cannot exceed 500 characters.");
    return new StockTransfer({
      id: input.id,
      transferNumber: input.transferNumber,
      materialId: input.materialId,
      materialSku: input.materialSku,
      materialName: input.materialName,
      displayUnit: input.displayUnit,
      quantityUnits: Units.positive(input.quantityUnits, "quantityUnits").value,
      status: "DRAFT",
      reasonCode: input.reasonCode?.trim() || null,
      note: note || null,
      source: null,
      destination: null,
      lotVerified: false,
      reservationExpiresAt: null,
      createdBy: input.createdBy,
      confirmedBy: null,
      confirmedAt: null,
      cancelledReason: null,
      version: 0,
    });
  }

  get id() {
    return this.props.id;
  }
  get transferNumber() {
    return this.props.transferNumber;
  }
  get materialId() {
    return this.props.materialId;
  }
  get quantityUnits() {
    return this.props.quantityUnits;
  }
  get status() {
    return this.props.status;
  }
  get source() {
    return this.props.source;
  }
  get destination() {
    return this.props.destination;
  }
  get version() {
    return this.props.version;
  }
  get displayUnit() {
    return this.props.displayUnit;
  }
  get reservationExpiresAt() {
    return this.props.reservationExpiresAt;
  }

  snapshot(): StockTransferProps {
    return {
      ...this.props,
      source: this.props.source ? { ...this.props.source } : null,
      destination: this.props.destination ? { ...this.props.destination } : null,
    };
  }

  private assertOpen() {
    if (["COMPLETED", "CANCELLED", "RESERVATION_EXPIRED"].includes(this.props.status)) {
      throw new DomainError("INVALID_STATE_TRANSITION", "This transfer can no longer be changed.", {
        status: this.props.status,
      });
    }
  }

  private assertStatus(allowed: StockTransferStatus[], action: string) {
    if (!allowed.includes(this.props.status)) {
      throw new DomainError("INVALID_STATE_TRANSITION", `Cannot ${action} while the transfer is ${this.props.status}.`, {
        status: this.props.status,
        allowed,
      });
    }
  }

  /** Scanning the source zone. Re-scanning resets the lot selection. */
  verifySource(input: { endpoint: TransferEndpoint; scanned: LocationQr; zoneMaterialId: string }) {
    this.assertOpen();
    this.assertStatus(["DRAFT", "SOURCE_VERIFIED"], "scan a source zone");

    if (input.zoneMaterialId !== this.props.materialId) {
      throw new DomainError("WRONG_LOCATION", "This zone is assigned to another material.", {
        expectedMaterialId: this.props.materialId,
        zoneMaterialId: input.zoneMaterialId,
      });
    }
    if (input.scanned.materialSku !== this.props.materialSku) {
      throw new DomainError("WRONG_LOCATION", "The scanned label is for another material.", {
        expected: this.props.materialSku,
        scanned: input.scanned.materialSku,
      });
    }

    this.props.source = { ...input.endpoint, stockLineId: null, lotId: null, lotNumber: null };
    this.props.status = "SOURCE_VERIFIED";
    this.props.lotVerified = false;
    return this;
  }

  selectLot(input: { stockLineId: string; lotId: string; lotNumber: string; zoneId: string; availableUnits: number }) {
    this.assertStatus(["SOURCE_VERIFIED", "DESTINATION_VERIFIED"], "select a lot");
    if (!this.props.source) throw new DomainError("INVALID_STATE_TRANSITION", "Scan the source zone first.");
    if (input.zoneId !== this.props.source.zoneId) {
      throw new DomainError("WRONG_LOCATION", "That lot is not stored in the scanned source zone.", {
        sourceZoneId: this.props.source.zoneId,
        lotZoneId: input.zoneId,
      });
    }
    if (input.availableUnits < this.props.quantityUnits) {
      throw new DomainError(
        "INSUFFICIENT_STOCK",
        `Only ${input.availableUnits} ${this.props.displayUnit} are available in this lot.`,
        { requestedUnits: this.props.quantityUnits, availableUnits: input.availableUnits },
      );
    }

    this.props.source = {
      ...this.props.source,
      stockLineId: input.stockLineId,
      lotId: input.lotId,
      lotNumber: input.lotNumber,
    };
    this.props.lotVerified = false;
    return this;
  }

  /** Scanning the destination zone. Capacity is checked against live numbers. */
  verifyDestination(input: { endpoint: TransferEndpoint; scanned: LocationQr; capacity: ZoneCapacity }) {
    this.assertOpen();
    this.assertStatus(["SOURCE_VERIFIED", "DESTINATION_VERIFIED"], "scan a destination zone");
    if (!this.props.source?.stockLineId) {
      throw new DomainError("INVALID_STATE_TRANSITION", "Select the source lot before scanning the destination.");
    }
    if (input.endpoint.zoneId === this.props.source.zoneId) {
      throw new DomainError("VALIDATION_FAILED", "Source and destination zones must be different.", {
        zoneId: input.endpoint.zoneId,
      });
    }
    if (input.capacity.materialId !== this.props.materialId) {
      throw new DomainError("WRONG_LOCATION", "The destination zone is assigned to another material.", {
        expectedMaterialId: this.props.materialId,
        zoneMaterialId: input.capacity.materialId,
      });
    }
    if (input.scanned.materialSku !== this.props.materialSku) {
      throw new DomainError("WRONG_LOCATION", "The scanned label is for another material.", {
        expected: this.props.materialSku,
        scanned: input.scanned.materialSku,
      });
    }
    input.capacity.assertReceivable(this.props.quantityUnits);

    this.props.destination = { ...input.endpoint };
    this.props.status = "DESTINATION_VERIFIED";
    return this;
  }

  markReserved(expiresAt: Date) {
    this.assertStatus(["DESTINATION_VERIFIED", "RESERVED"], "reserve");
    this.props.status = "RESERVED";
    this.props.reservationExpiresAt = expiresAt;
    return this;
  }

  assertReservationValid(now: Date) {
    if (!this.props.reservationExpiresAt) return;
    if (this.props.reservationExpiresAt.getTime() <= now.getTime()) {
      throw new DomainError("RESERVATION_EXPIRED", undefined, { transferId: this.props.id });
    }
  }

  /** Reading the lot number off the physical stock, after it is reserved. */
  verifyLot(lotNumber: string) {
    this.assertStatus(["RESERVED", "READY_TO_CONFIRM"], "verify the lot");
    const expected = this.props.source?.lotNumber;
    if (!expected) throw new DomainError("INVALID_STATE_TRANSITION", "Select the source lot first.");
    if (lotNumber.trim().toUpperCase() !== expected.toUpperCase()) {
      throw new DomainError("WRONG_LOT", `Wrong lot. Expected ${expected}.`, { expected, submitted: lotNumber });
    }
    this.props.lotVerified = true;
    this.props.status = "READY_TO_CONFIRM";
    return this;
  }

  complete(input: { actorId: string; now: Date }) {
    this.assertStatus(["READY_TO_CONFIRM"], "confirm");
    if (!this.props.lotVerified) throw new DomainError("VERIFICATION_REQUIRED", "Verify the lot before confirming.");
    this.assertReservationValid(input.now);
    this.props.status = "COMPLETED";
    this.props.confirmedBy = input.actorId;
    this.props.confirmedAt = input.now;
    return this;
  }

  cancel(input: { reason?: string | null }) {
    if (this.props.status === "COMPLETED") {
      throw new DomainError("INVALID_STATE_TRANSITION", "A completed transfer cannot be cancelled.");
    }
    this.props.status = "CANCELLED";
    this.props.cancelledReason = input.reason?.trim() || null;
    return this;
  }

  expireReservation() {
    if (!["RESERVED", "READY_TO_CONFIRM"].includes(this.props.status)) return this;
    this.props.status = "RESERVATION_EXPIRED";
    return this;
  }

  /** Values guaranteed present once the transfer reached READY_TO_CONFIRM. */
  confirmedRoute() {
    const source = this.props.source;
    const destination = this.props.destination;
    if (!source?.stockLineId || !source.lotId || !destination) {
      throw new DomainError("INVALID_STATE_TRANSITION", "The transfer route is incomplete.");
    }
    return {
      stockLineId: source.stockLineId,
      lotId: source.lotId,
      lotNumber: source.lotNumber!,
      sourceZoneId: source.zoneId,
      sourceContainerId: source.containerId,
      destinationZoneId: destination.zoneId,
      destinationContainerId: destination.containerId,
    };
  }
}
