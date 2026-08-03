import { WarehouseCalendar } from "../../shared/services/WarehouseCalendar";
import type { LotQcStatus, LotStatus, StockLot } from "../entities/StockLot";

export type IneligibilityReason =
  | "STATUS_NOT_READY"
  | "QC_NOT_PASSED"
  | "ZONE_BLOCKED"
  | "NO_AVAILABLE_QUANTITY"
  | "EXPIRED";

export type EligibilityPolicy = {
  /**
   * Only READY_PICK counts. rm-wms deliberately narrowed this from the wider
   * legacy set (RELEASED / AVAILABLE) so that a lot becomes pickable exclusively
   * through a passed QC order — see lib/wms.test.ts.
   */
  readonly pickableStatuses: readonly LotStatus[];
  readonly passedQcStatuses: readonly LotQcStatus[];
};

export const DEFAULT_ELIGIBILITY_POLICY: EligibilityPolicy = {
  pickableStatuses: ["READY_PICK"],
  passedQcStatuses: ["PASSED", "PARTIALLY_PASSED"],
};

/**
 * The single authority on "may this lot be picked right now".
 * Both the planner and the execution guards call this — no duplicate predicates.
 */
export class FefoEligibility {
  constructor(
    private readonly calendar = new WarehouseCalendar(),
    private readonly policy: EligibilityPolicy = DEFAULT_ELIGIBILITY_POLICY,
  ) {}

  reasonFor(lot: StockLot, now: Date): IneligibilityReason | null {
    if (!this.policy.pickableStatuses.includes(lot.status)) return "STATUS_NOT_READY";
    if (!this.policy.passedQcStatuses.includes(lot.qcStatus)) return "QC_NOT_PASSED";
    if (lot.zoneBlocked) return "ZONE_BLOCKED";
    if (!lot.available.isPositive()) return "NO_AVAILABLE_QUANTITY";
    if (!this.calendar.isPickable(lot.effectiveExpiry, now)) return "EXPIRED";
    return null;
  }

  isEligible(lot: StockLot, now: Date) {
    return this.reasonFor(lot, now) === null;
  }

  /**
   * Same checks minus the availability one: during execution the units are
   * already reserved for this pick, so `available` is legitimately zero. Disposition,
   * QC verdict, zone block and expiry must still hold — a lot that expired or failed
   * a re-inspection after reservation must not leave the building.
   */
  isEligibleForExecution(lot: StockLot, now: Date) {
    const reason = this.reasonFor(lot, now);
    return reason === null || reason === "NO_AVAILABLE_QUANTITY";
  }

  /**
   * FEFO order: earliest effective expiry, then oldest receipt, then lot number,
   * then zone number — the last two only to make the plan deterministic.
   */
  static compare(a: StockLot, b: StockLot) {
    return (
      a.effectiveExpiry.getTime() - b.effectiveExpiry.getTime() ||
      a.receivedAt.getTime() - b.receivedAt.getTime() ||
      a.lotNumber.localeCompare(b.lotNumber) ||
      a.zoneNumber - b.zoneNumber
    );
  }
}
