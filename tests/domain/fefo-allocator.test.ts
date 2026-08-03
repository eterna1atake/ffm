import { describe, expect, it } from "vitest";
import { FefoAllocator } from "@/src/domain/inventory/services/FefoAllocator";
import { FefoEligibility } from "@/src/domain/inventory/services/FefoEligibility";
import { WarehouseCalendar } from "@/src/domain/shared/services/WarehouseCalendar";
import { stockLot } from "./helpers/stock-lot-builder";

const NOW = new Date("2026-07-30T00:00:00Z");
const allocator = new FefoAllocator(new FefoEligibility(new WarehouseCalendar("Asia/Bangkok")));

const lotNumbers = (plan: { lines: { lotNumber: string }[] }) => plan.lines.map((line) => line.lotNumber);
const split = (plan: { lines: { lotNumber: string; plannedUnits: number }[] }) =>
  plan.lines.map((line) => [line.lotNumber, line.plannedUnits]);

describe("FefoAllocator", () => {
  it("takes the nearest effective expiry first", () => {
    const plan = allocator.allocate({
      candidates: [
        stockLot({ lotNumber: "LOT-LATER", expiryAt: new Date("2026-10-01T00:00:00Z") }),
        stockLot({ lotNumber: "LOT-EARLIER", expiryAt: new Date("2026-09-01T00:00:00Z") }),
      ],
      materialId: "cocoa",
      requestedUnits: 5,
      now: NOW,
    });
    expect(lotNumbers(plan)).toEqual(["LOT-EARLIER"]);
  });

  it("splits across lots when the first lot is short", () => {
    const plan = allocator.allocate({
      candidates: [
        stockLot({ lotNumber: "LOT-A", quantityUnits: 20, expiryAt: new Date("2026-09-01T00:00:00Z") }),
        stockLot({ lotNumber: "LOT-B", quantityUnits: 15, expiryAt: new Date("2026-10-01T00:00:00Z") }),
      ],
      materialId: "cocoa",
      requestedUnits: 30,
      now: NOW,
    });
    expect(split(plan)).toEqual([
      ["LOT-A", 20],
      ["LOT-B", 10],
    ]);
    expect(plan.shortageUnits).toBe(0);
    expect(plan.allocatedUnits).toBe(30);
  });

  it("reports a shortage instead of throwing", () => {
    const plan = allocator.allocate({
      candidates: [stockLot({ lotNumber: "LOT-A", quantityUnits: 4 })],
      materialId: "cocoa",
      requestedUnits: 30,
      now: NOW,
    });
    expect(plan.allocatedUnits).toBe(4);
    expect(plan.shortageUnits).toBe(26);
  });

  it("only treats READY_PICK + passed QC as eligible", () => {
    const plan = allocator.allocate({
      candidates: [
        stockLot({ lotNumber: "LOT-PENDING", status: "PENDING_QC", qcStatus: "PENDING" }),
        stockLot({ lotNumber: "LOT-BLOCKED", status: "BLOCKED" }),
        stockLot({ lotNumber: "LOT-QUARANTINE", status: "QUARANTINE" }),
        stockLot({ lotNumber: "LOT-REJECTED", status: "QC_REJECTED", qcStatus: "REJECTED" }),
        stockLot({ lotNumber: "LOT-READY" }),
      ],
      materialId: "cocoa",
      requestedUnits: 5,
      now: NOW,
    });
    expect(lotNumbers(plan)).toEqual(["LOT-READY"]);
  });

  it("excludes lots whose zone is blocked", () => {
    const plan = allocator.allocate({
      candidates: [
        stockLot({ lotNumber: "LOT-IN-BLOCKED-ZONE", zoneBlocked: true, expiryAt: new Date("2026-08-05T00:00:00Z") }),
        stockLot({ lotNumber: "LOT-OK", expiryAt: new Date("2026-09-05T00:00:00Z") }),
      ],
      materialId: "cocoa",
      requestedUnits: 5,
      now: NOW,
    });
    expect(lotNumbers(plan)).toEqual(["LOT-OK"]);
  });

  it("excludes return and disposal pending lots", () => {
    const plan = allocator.allocate({
      candidates: [
        stockLot({ lotNumber: "LOT-RETURN", status: "RETURN_PENDING", expiryAt: new Date("2026-09-01T00:00:00Z") }),
        stockLot({ lotNumber: "LOT-DISPOSE", status: "DISPOSAL_PENDING", expiryAt: new Date("2026-09-02T00:00:00Z") }),
        stockLot({ lotNumber: "LOT-OK", expiryAt: new Date("2026-09-03T00:00:00Z") }),
      ],
      materialId: "cocoa",
      requestedUnits: 5,
      now: NOW,
    });
    expect(lotNumbers(plan)).toEqual(["LOT-OK"]);
  });

  it("uses the opened expiry date once a package is opened", () => {
    const plan = allocator.allocate({
      candidates: [
        stockLot({
          lotNumber: "LOT-OPENED",
          expiryAt: new Date("2026-12-01T00:00:00Z"),
          openedExpiryAt: new Date("2026-08-05T00:00:00Z"),
        }),
        stockLot({ lotNumber: "LOT-SEALED", expiryAt: new Date("2026-09-01T00:00:00Z") }),
      ],
      materialId: "cocoa",
      requestedUnits: 5,
      now: NOW,
    });
    expect(lotNumbers(plan)).toEqual(["LOT-OPENED"]);
  });

  it("treats stock expiring on the warehouse date as not pickable", () => {
    const now = new Date("2026-07-31T06:00:00Z");
    const plan = allocator.allocate({
      candidates: [
        stockLot({ lotNumber: "LOT-TODAY", expiryAt: new Date("2026-07-31T16:00:00Z") }),
        stockLot({ lotNumber: "LOT-TOMORROW", expiryAt: new Date("2026-08-01T16:00:00Z") }),
      ],
      materialId: "cocoa",
      requestedUnits: 5,
      now,
    });
    expect(lotNumbers(plan)).toEqual(["LOT-TOMORROW"]);
  });

  it("subtracts reserved units from the allocatable quantity", () => {
    const plan = allocator.allocate({
      candidates: [stockLot({ lotNumber: "LOT-RES", quantityUnits: 30, reservedUnits: 12 })],
      materialId: "cocoa",
      requestedUnits: 30,
      now: NOW,
    });
    expect(plan.lines[0]).toMatchObject({ lotNumber: "LOT-RES", plannedUnits: 18, availableUnits: 18 });
    expect(plan.shortageUnits).toBe(12);
  });

  it("breaks an expiry tie by received date, then lot number", () => {
    const plan = allocator.allocate({
      candidates: [
        stockLot({ lotNumber: "LOT-C", receivedAt: new Date("2026-07-10T00:00:00Z") }),
        stockLot({ lotNumber: "LOT-B", receivedAt: new Date("2026-07-01T00:00:00Z") }),
        stockLot({ lotNumber: "LOT-A", receivedAt: new Date("2026-07-01T00:00:00Z") }),
      ],
      materialId: "cocoa",
      requestedUnits: 30,
      now: NOW,
    });
    expect(lotNumbers(plan)).toEqual(["LOT-A", "LOT-B", "LOT-C"]);
  });

  it("ignores lots of other materials", () => {
    const plan = allocator.allocate({
      candidates: [
        stockLot({ lotNumber: "MILK", materialId: "milk", expiryAt: new Date("2026-08-01T00:00:00Z") }),
        stockLot({ lotNumber: "COCOA", expiryAt: new Date("2026-09-01T00:00:00Z") }),
      ],
      materialId: "cocoa",
      requestedUnits: 5,
      now: NOW,
    });
    expect(lotNumbers(plan)).toEqual(["COCOA"]);
  });

  it("rejects a non-positive request", () => {
    expect(() =>
      allocator.allocate({ candidates: [stockLot()], materialId: "cocoa", requestedUnits: 0, now: NOW }),
    ).toThrowError(/greater than zero/);
    expect(() =>
      allocator.allocate({ candidates: [stockLot()], materialId: "cocoa", requestedUnits: 1.5, now: NOW }),
    ).toThrowError(/whole number/);
  });

  it("sums available units for the material", () => {
    const candidates = [
      stockLot({ quantityUnits: 10, reservedUnits: 4 }),
      stockLot({ quantityUnits: 6 }),
      stockLot({ quantityUnits: 99, status: "PENDING_QC", qcStatus: "PENDING" }),
    ];
    expect(allocator.availableToPick(candidates, "cocoa", NOW).value).toBe(12);
  });

  it("detects a stale plan when the balance moved", () => {
    const before = allocator.allocate({
      candidates: [stockLot({ stockLineId: "line-x", lotNumber: "LOT-A", quantityUnits: 10 })],
      materialId: "cocoa",
      requestedUnits: 10,
      now: NOW,
    });
    const after = allocator.allocate({
      candidates: [stockLot({ stockLineId: "line-x", lotNumber: "LOT-A", quantityUnits: 10, reservedUnits: 4 })],
      materialId: "cocoa",
      requestedUnits: 10,
      now: NOW,
    });
    expect(FefoAllocator.planMatches(before, before)).toBe(true);
    expect(FefoAllocator.planMatches(before, after)).toBe(false);
  });
});
