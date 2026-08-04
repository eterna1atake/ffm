import { DomainError } from "../../shared/errors/DomainError";
import { WarehouseCalendar } from "../../shared/services/WarehouseCalendar";
import type { LotStatus, StockLot } from "../entities/StockLot";

/** Why a lot leaves the building. Drives the worklist tabs and the ledger reason. */
export type RemovalCategory = "EXPIRED" | "QC_REJECTED";

export type RemovalBlockReason =
  | "NOT_EXPIRED_OR_REJECTED"
  | "QC_IN_PROGRESS"
  | "ALREADY_LEAVING"
  | "NO_STOCK"
  | "STOCK_RESERVED";

/**
 * Statuses that still allow removal once the lot is physically past its expiry.
 *
 * The stored status lags reality: `EXPIRED` is written by the nightly
 * reconciliation, so between the expiry moment and that run a lot sits at
 * READY_PICK while being unusable. Expiry by date is the fact; the status is a
 * cache of it, so both are accepted.
 */
const REMOVABLE_ONCE_EXPIRED: readonly LotStatus[] = [
  "READY_PICK",
  "PENDING_QC",
  "RETEST_REQUIRED",
  "QUARANTINE",
  "BLOCKED",
];

/** Already on its way out (or gone) through another flow — removal would double-count. */
const LEAVING_STATUSES: readonly LotStatus[] = [
  "RETURN_PENDING",
  "RETURN_READY",
  "RETURNED",
  "REMOVAL_PENDING",
  "REMOVED",
  "DISPOSAL_PENDING",
  "DISPOSED",
  "CONSUMED",
];

export const REMOVAL_REASON_MIN_LENGTH = 3;
export const REMOVAL_REASON_MAX_LENGTH = 500;

/** Terminal disposition after a removal. One status, so reports never split the same event. */
export const REMOVED_LOT_STATUS: LotStatus = "REMOVED";

export type RemovalLine = {
  stockLineId: string;
  zoneId: string;
  containerId: string;
  qrZoneCode: string;
  quantityUnits: number;
  expectedVersion: number;
};

export type RemovalPlan = {
  lotId: string;
  lotNumber: string;
  materialId: string;
  category: RemovalCategory;
  totalUnits: number;
  lines: RemovalLine[];
};

/**
 * The single authority on "may this stock be removed from inventory, and why".
 *
 * Mirrors `FefoEligibility`: one `blockReasonFor` predicate that both the
 * worklist and the write path call, so a row can never be offered for removal
 * that the mutation would then reject.
 */
export class StockRemovalPolicy {
  constructor(private readonly calendar = new WarehouseCalendar()) {}

  /** Which tab the lot belongs on, ignoring stock and reservations. */
  categoryFor(lot: StockLot, now: Date): RemovalCategory | null {
    if (lot.status === "QC_REJECTED") return "QC_REJECTED";
    if (lot.status === "EXPIRED") return "EXPIRED";
    if (this.calendar.isExpired(lot.effectiveExpiry, now) && REMOVABLE_ONCE_EXPIRED.includes(lot.status)) {
      return "EXPIRED";
    }
    return null;
  }

  /**
   * `null` means removable. Every line of the lot is considered together: status
   * is a lot-level fact, so a lot is removed in full or not at all.
   */
  blockReasonFor(lines: readonly StockLot[], now: Date): RemovalBlockReason | null {
    const [first] = lines;
    if (!first) return "NO_STOCK";
    if (LEAVING_STATUSES.includes(first.status)) return "ALREADY_LEAVING";
    if (first.status === "QC_IN_PROGRESS") return "QC_IN_PROGRESS";
    if (this.categoryFor(first, now) === null) return "NOT_EXPIRED_OR_REJECTED";

    const onHand = lines.reduce((sum, line) => sum + line.onHand.value, 0);
    if (onHand <= 0) return "NO_STOCK";
    // Reserved covers pick reservations *and* active transfer holds: another
    // process is mid-flight on these units and must be settled first.
    if (lines.some((line) => line.reserved.isPositive())) return "STOCK_RESERVED";
    return null;
  }

  isRemovable(lines: readonly StockLot[], now: Date) {
    return this.blockReasonFor(lines, now) === null;
  }

  /**
   * Full-lot removal plan, one entry per zone that still holds stock. Throws the
   * mapped domain error when the lot is not removable — the caller does not
   * re-derive the rules.
   */
  plan(lines: readonly StockLot[], now: Date): RemovalPlan {
    const reason = this.blockReasonFor(lines, now);
    if (reason) throw blockError(reason, lines);

    const first = lines[0];
    const withStock = lines.filter((line) => line.onHand.isPositive());

    return {
      lotId: first.lotId,
      lotNumber: first.lotNumber,
      materialId: first.materialId,
      category: this.categoryFor(first, now)!,
      totalUnits: withStock.reduce((sum, line) => sum + line.onHand.value, 0),
      lines: withStock.map((line) => ({
        stockLineId: line.stockLineId,
        zoneId: line.zoneId,
        containerId: line.containerId,
        qrZoneCode: line.qrZoneCode,
        quantityUnits: line.onHand.value,
        expectedVersion: line.version,
      })),
    };
  }

  /**
   * Removal is irreversible and audited, so the reason is mandatory — a blank or
   * one-character remark makes the ledger row worthless to an auditor.
   */
  static normalizeReason(raw: string | null | undefined) {
    const reason = (raw ?? "").trim();
    if (reason.length < REMOVAL_REASON_MIN_LENGTH) {
      throw new DomainError("REMOVAL_REASON_REQUIRED", undefined, { minLength: REMOVAL_REASON_MIN_LENGTH });
    }
    if (reason.length > REMOVAL_REASON_MAX_LENGTH) {
      throw new DomainError("NOTE_TOO_LONG", undefined, { maxLength: REMOVAL_REASON_MAX_LENGTH });
    }
    return reason;
  }
}

function blockError(reason: RemovalBlockReason, lines: readonly StockLot[]) {
  const details = { reason, lotId: lines[0]?.lotId, lotNumber: lines[0]?.lotNumber };
  if (reason === "STOCK_RESERVED") {
    return new DomainError("REMOVAL_BLOCKED_BY_RESERVATION", undefined, details);
  }
  if (reason === "NO_STOCK") {
    return new DomainError("INSUFFICIENT_STOCK", "This lot has no stock left to remove.", details);
  }
  return new DomainError("LOT_NOT_REMOVABLE", MESSAGES[reason], details);
}

const MESSAGES: Record<RemovalBlockReason, string | undefined> = {
  NOT_EXPIRED_OR_REJECTED: "Only expired or QC-rejected lots can be removed from inventory.",
  QC_IN_PROGRESS: "Finish or cancel the QC inspection before removing this lot.",
  ALREADY_LEAVING: "This lot is already being returned, removed, or consumed.",
  NO_STOCK: undefined,
  STOCK_RESERVED: undefined,
};
