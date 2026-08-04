import { describe, expect, it } from "vitest";
import { StockRemovalPolicy } from "@/src/domain/inventory/services/StockRemovalPolicy";
import { DomainError } from "@/src/domain/shared/errors/DomainError";
import { WarehouseCalendar } from "@/src/domain/shared/services/WarehouseCalendar";
import { stockLot } from "./helpers/stock-lot-builder";

const NOW = new Date("2026-07-30T00:00:00Z");
const policy = new StockRemovalPolicy(new WarehouseCalendar("Asia/Bangkok"));

const expired = { expiryAt: new Date("2026-07-01T00:00:00Z") };
const future = { expiryAt: new Date("2026-12-01T00:00:00Z") };

describe("StockRemovalPolicy — categories", () => {
  it("puts a QC-rejected lot on the QC tab even when its expiry is far off", () => {
    const lot = stockLot({ status: "QC_REJECTED", qcStatus: "REJECTED", ...future });
    expect(policy.categoryFor(lot, NOW)).toBe("QC_REJECTED");
  });

  it("puts a lot already flagged EXPIRED on the expiry tab", () => {
    expect(policy.categoryFor(stockLot({ status: "EXPIRED", ...expired }), NOW)).toBe("EXPIRED");
  });

  it("treats stock past its expiry as expired before the reconciliation has run", () => {
    // Status still READY_PICK: the nightly job has not flipped it yet.
    expect(policy.categoryFor(stockLot({ status: "READY_PICK", ...expired }), NOW)).toBe("EXPIRED");
  });

  it("uses the opened expiry when a package has been opened", () => {
    const lot = stockLot({
      status: "READY_PICK",
      expiryAt: new Date("2026-12-01T00:00:00Z"),
      openedExpiryAt: new Date("2026-07-10T00:00:00Z"),
    });
    expect(policy.categoryFor(lot, NOW)).toBe("EXPIRED");
  });

  it("does not offer healthy stock for removal", () => {
    expect(policy.categoryFor(stockLot({ status: "READY_PICK", ...future }), NOW)).toBeNull();
  });
});

describe("StockRemovalPolicy — block reasons", () => {
  const reasonFor = (lot: ReturnType<typeof stockLot>) => policy.blockReasonFor([lot], NOW);

  it("allows an expired lot with unreserved stock", () => {
    expect(reasonFor(stockLot({ status: "EXPIRED", ...expired }))).toBeNull();
  });

  it("blocks stock that is neither expired nor rejected", () => {
    expect(reasonFor(stockLot({ status: "READY_PICK", ...future }))).toBe("NOT_EXPIRED_OR_REJECTED");
  });

  it("blocks a lot under inspection so the open QC order keeps its stock", () => {
    expect(reasonFor(stockLot({ status: "QC_IN_PROGRESS", qcStatus: "IN_INSPECTION", ...expired }))).toBe(
      "QC_IN_PROGRESS",
    );
  });

  it("blocks a lot that is already leaving through the return flow", () => {
    expect(reasonFor(stockLot({ status: "RETURN_READY", ...expired }))).toBe("ALREADY_LEAVING");
  });

  it("blocks a lot that has already been removed", () => {
    expect(reasonFor(stockLot({ status: "REMOVED", quantityUnits: 0, ...expired }))).toBe("ALREADY_LEAVING");
  });

  it("blocks an empty lot", () => {
    expect(reasonFor(stockLot({ status: "EXPIRED", quantityUnits: 0, ...expired }))).toBe("NO_STOCK");
    expect(policy.blockReasonFor([], NOW)).toBe("NO_STOCK");
  });

  it("blocks while any zone of the lot still carries a reservation or transfer hold", () => {
    const lines = [
      stockLot({ lotId: "lot-1", status: "EXPIRED", quantityUnits: 10, reservedUnits: 0, ...expired }),
      stockLot({ lotId: "lot-1", status: "EXPIRED", quantityUnits: 6, reservedUnits: 6, ...expired }),
    ];
    expect(policy.blockReasonFor(lines, NOW)).toBe("STOCK_RESERVED");
  });
});

describe("StockRemovalPolicy — plan", () => {
  it("removes every zone of the lot and totals the units", () => {
    const lines = [
      stockLot({
        lotId: "lot-1",
        lotNumber: "L-1",
        status: "EXPIRED",
        quantityUnits: 10,
        zoneId: "zone-a",
        qrZoneCode: "ZA",
        version: 3,
        ...expired,
      }),
      stockLot({
        lotId: "lot-1",
        lotNumber: "L-1",
        status: "EXPIRED",
        quantityUnits: 4,
        zoneId: "zone-b",
        qrZoneCode: "ZB",
        version: 7,
        ...expired,
      }),
      // Zero-balance line: nothing to write off, so it stays out of the plan.
      stockLot({ lotId: "lot-1", lotNumber: "L-1", status: "EXPIRED", quantityUnits: 0, zoneId: "zone-c", ...expired }),
    ];

    const plan = policy.plan(lines, NOW);

    expect(plan.category).toBe("EXPIRED");
    expect(plan.totalUnits).toBe(14);
    expect(plan.lines.map((line) => [line.zoneId, line.quantityUnits, line.expectedVersion])).toEqual([
      ["zone-a", 10, 3],
      ["zone-b", 4, 7],
    ]);
  });

  it("refuses to plan a removal the policy blocks", () => {
    const lines = [stockLot({ status: "READY_PICK", ...future })];
    expect(() => policy.plan(lines, NOW)).toThrowError(DomainError);
    try {
      policy.plan(lines, NOW);
    } catch (error) {
      expect((error as DomainError).code).toBe("LOT_NOT_REMOVABLE");
    }
  });

  it("maps a reserved lot to its own error code so the operator knows what to cancel", () => {
    const lines = [stockLot({ status: "EXPIRED", quantityUnits: 5, reservedUnits: 5, ...expired })];
    try {
      policy.plan(lines, NOW);
      throw new Error("expected the plan to be refused");
    } catch (error) {
      expect((error as DomainError).code).toBe("REMOVAL_BLOCKED_BY_RESERVATION");
    }
  });
});

describe("StockRemovalPolicy — reason", () => {
  it("trims the operator's remark", () => {
    expect(StockRemovalPolicy.normalizeReason("  Torn sack, destroyed  ")).toBe("Torn sack, destroyed");
  });

  it("rejects a blank or throwaway reason", () => {
    for (const value of [undefined, null, "", "   ", "x"]) {
      try {
        StockRemovalPolicy.normalizeReason(value);
        throw new Error(`expected ${JSON.stringify(value)} to be rejected`);
      } catch (error) {
        expect((error as DomainError).code).toBe("REMOVAL_REASON_REQUIRED");
      }
    }
  });

  it("rejects a reason longer than the column allows", () => {
    try {
      StockRemovalPolicy.normalizeReason("x".repeat(501));
      throw new Error("expected the reason to be rejected");
    } catch (error) {
      expect((error as DomainError).code).toBe("NOTE_TOO_LONG");
    }
  });
});
