import { Units } from "../../shared/value-objects/Units";
import type { StockLot } from "../entities/StockLot";
import { FefoEligibility } from "./FefoEligibility";

export type FefoLine = {
  sequence: number;
  stockLineId: string;
  lotId: string;
  lotNumber: string;
  containerId: string;
  containerCode: string;
  zoneId: string;
  zoneNumber: number;
  qrZoneCode: string;
  plannedUnits: number;
  availableUnits: number;
  effectiveExpiry: Date;
  receivedAt: Date;
};

export type FefoPlan = {
  materialId: string;
  requestedUnits: number;
  allocatedUnits: number;
  shortageUnits: number;
  lines: FefoLine[];
};

/**
 * Pure FEFO planner. It decides *which lots, in which order, in what quantity* —
 * it never touches persistence, reservations, or HTTP. This is the only place in
 * the codebase allowed to implement FEFO ordering.
 */
export class FefoAllocator {
  constructor(private readonly eligibility = new FefoEligibility()) {}

  /** Eligible lots for one material, already in FEFO order. */
  eligibleLots(candidates: readonly StockLot[], materialId: string, now: Date) {
    return candidates
      .filter((lot) => lot.materialId === materialId && this.eligibility.isEligible(lot, now))
      .sort(FefoEligibility.compare);
  }

  availableToPick(candidates: readonly StockLot[], materialId: string, now: Date) {
    return this.eligibleLots(candidates, materialId, now).reduce(
      (total, lot) => total.plus(lot.available),
      Units.zero,
    );
  }

  /**
   * Splits `requestedUnits` across eligible lots in FEFO order.
   * A shortage is reported, never thrown — the caller decides whether a partial
   * plan is acceptable (DRAFT/EXCEPTION) or must fail (reserve).
   */
  allocate(input: {
    candidates: readonly StockLot[];
    materialId: string;
    requestedUnits: number;
    now: Date;
  }): FefoPlan {
    const requested = Units.positive(input.requestedUnits, "requestedUnits");
    const eligible = this.eligibleLots(input.candidates, input.materialId, input.now);

    let remaining = requested;
    const lines: FefoLine[] = [];

    for (const lot of eligible) {
      if (remaining.isZero()) break;
      const take = remaining.min(lot.available);
      if (take.isZero()) continue;
      remaining = remaining.minus(take);
      lines.push({
        sequence: lines.length + 1,
        stockLineId: lot.stockLineId,
        lotId: lot.lotId,
        lotNumber: lot.lotNumber,
        containerId: lot.containerId,
        containerCode: lot.containerCode,
        zoneId: lot.zoneId,
        zoneNumber: lot.zoneNumber,
        qrZoneCode: lot.qrZoneCode,
        plannedUnits: take.value,
        availableUnits: lot.available.value,
        effectiveExpiry: lot.effectiveExpiry,
        receivedAt: lot.receivedAt,
      });
    }

    return {
      materialId: input.materialId,
      requestedUnits: requested.value,
      allocatedUnits: requested.value - remaining.value,
      shortageUnits: remaining.value,
      lines,
    };
  }

  /**
   * True when a stored plan still matches what FEFO would produce now.
   * Compares only line identity and quantity — that is what a reservation depends on.
   */
  static planMatches(
    stored: { lines: readonly { stockLineId: string; plannedUnits: number }[] },
    current: { lines: readonly { stockLineId: string; plannedUnits: number }[] },
  ) {
    return (
      stored.lines.length === current.lines.length &&
      stored.lines.every(
        (line, index) =>
          current.lines[index]?.stockLineId === line.stockLineId &&
          current.lines[index]?.plannedUnits === line.plannedUnits,
      )
    );
  }
}
