import { describe, expect, it } from "vitest";
import { PickOrder, type PickAllocationProps } from "@/src/domain/picking/entities/PickOrder";
import { FefoAllocator } from "@/src/domain/inventory/services/FefoAllocator";
import { FefoEligibility } from "@/src/domain/inventory/services/FefoEligibility";
import { WarehouseCalendar } from "@/src/domain/shared/services/WarehouseCalendar";
import { LocationQr } from "@/src/domain/shared/value-objects/LocationQr";
import { stockLot } from "./helpers/stock-lot-builder";

const NOW = new Date("2026-08-03T03:00:00Z");
const allocator = new FefoAllocator(new FefoEligibility(new WarehouseCalendar("Asia/Bangkok")));

let counter = 0;
const nextId = () => `alloc-${++counter}`;

function planned(requestedUnits: number, lots = [stockLot({ lotNumber: "LOT-A", quantityUnits: 20, zoneNumber: 1, qrZoneCode: "ZA", expiryAt: new Date("2026-09-01T00:00:00Z") }), stockLot({ lotNumber: "LOT-B", quantityUnits: 20, zoneNumber: 2, qrZoneCode: "ZB", expiryAt: new Date("2026-10-01T00:00:00Z") })]) {
  const order = PickOrder.create({
    id: "pick-1",
    pickNumber: "PICK-20260803-AAA111",
    materialId: "cocoa",
    materialSku: "COCOA-POWDER",
    materialName: "Cocoa Powder",
    displayUnit: "Sacks",
    requestedUnits,
    requestedBy: "operator",
  });
  const plan = allocator.allocate({ candidates: lots, materialId: "cocoa", requestedUnits, now: NOW });
  const byLine = new Map(lots.map((lot) => [lot.stockLineId, lot]));
  order.applyPlan({
    plan,
    idFor: nextId,
    lines: plan.lines.map((line) => {
      const lot = byLine.get(line.stockLineId)!;
      return {
        stockLineId: line.stockLineId,
        lotId: line.lotId,
        zoneId: line.zoneId,
        lotNumber: line.lotNumber,
        containerId: line.containerId,
        containerCode: line.containerCode,
        materialSku: lot.materialSku,
        qrZoneCode: line.qrZoneCode,
        zoneNumber: line.zoneNumber,
        plannedUnits: line.plannedUnits,
        effectiveExpiry: line.effectiveExpiry,
      };
    }),
  });
  return order;
}

function qrFor(line: PickAllocationProps) {
  return LocationQr.build({
    materialSku: line.materialSku,
    containerCode: line.containerCode,
    zoneLetter: line.qrZoneCode.replace(/^Z/, "") as "A",
  });
}

function readyToConfirm(order: PickOrder) {
  order.markReserved();
  order.start(NOW);
  const line = order.currentAllocation()!;
  order.verifyLocation(line.id, qrFor(line));
  order.verifyLot(line.id, line.lotNumber);
  return order.currentAllocation()!;
}

describe("PickOrder plan", () => {
  it("plans in FEFO order and reports no shortage", () => {
    const order = planned(30);
    expect(order.status).toBe("PLANNED");
    expect(order.allocations.map((line) => [line.lotNumber, line.plannedUnits])).toEqual([
      ["LOT-A", 20],
      ["LOT-B", 10],
    ]);
  });

  it("goes to EXCEPTION when stock is short", () => {
    const order = planned(60, [stockLot({ lotNumber: "LOT-A", quantityUnits: 10 })]);
    expect(order.status).toBe("EXCEPTION");
    expect(order.shortageUnits).toBe(50);
  });

  it("refuses to reserve while short", () => {
    expect(() => planned(60, [stockLot({ quantityUnits: 10 })]).markReserved()).toThrowError(/available/);
  });

  it("rejects a note longer than 500 characters", () => {
    expect(() =>
      PickOrder.create({
        id: "p",
        pickNumber: "PICK-1",
        materialId: "cocoa",
        materialSku: "COCOA-POWDER",
        materialName: "Cocoa",
        displayUnit: "Sacks",
        requestedUnits: 1,
        requestedBy: "op",
        note: "x".repeat(501),
      }),
    ).toThrowError(/500 characters/);
  });
});

describe("PickOrder execution", () => {
  it("requires reservation before starting", () => {
    expect(() => planned(30).start(NOW)).toThrowError(/Reserve the pick/);
  });

  it("enforces the FEFO sequence", () => {
    const order = planned(30);
    order.markReserved();
    order.start(NOW);
    const [first, second] = order.allocations;
    expect(order.currentAllocation()?.id).toBe(first.id);
    expect(() => order.verifyLocation(second.id, qrFor(second))).toThrowError(/previous FEFO lot/);
  });

  it("rejects the wrong zone scan", () => {
    const order = planned(30);
    order.markReserved();
    order.start(NOW);
    const line = order.currentAllocation()!;
    const wrong = LocationQr.build({ materialSku: line.materialSku, containerCode: line.containerCode, zoneLetter: "F" });
    expect(() => order.verifyLocation(line.id, wrong)).toThrowError(/Wrong zone/);
  });

  it("requires the zone scan before the lot number", () => {
    const order = planned(30);
    order.markReserved();
    order.start(NOW);
    const line = order.currentAllocation()!;
    expect(() => order.verifyLot(line.id, line.lotNumber)).toThrowError(/Scan the assigned zone/);
  });

  it("rejects the wrong lot number", () => {
    const order = planned(30);
    order.markReserved();
    order.start(NOW);
    const line = order.currentAllocation()!;
    order.verifyLocation(line.id, qrFor(line));
    expect(() => order.verifyLot(line.id, "NOT-THE-LOT")).toThrowError(/Wrong lot/);
  });

  it("refuses to confirm before both verifications", () => {
    const order = planned(30);
    order.markReserved();
    order.start(NOW);
    const line = order.currentAllocation()!;
    expect(() =>
      order.confirmAllocation({ allocationId: line.id, actualUnits: 20, now: NOW }),
    ).toThrowError(/Verify the zone and lot/);
  });

  it("refuses to over-pick", () => {
    const order = planned(30);
    const line = readyToConfirm(order);
    expect(() => order.confirmAllocation({ allocationId: line.id, actualUnits: 25, now: NOW })).toThrowError(
      /Maximum for this lot is 20/,
    );
  });

  it("requires a reason for a short pick and reports the released units", () => {
    const order = planned(30);
    const line = readyToConfirm(order);
    expect(() => order.confirmAllocation({ allocationId: line.id, actualUnits: 15, now: NOW })).toThrowError(
      /reason/,
    );
    const outcome = order.confirmAllocation({
      allocationId: line.id,
      actualUnits: 15,
      reason: "damaged sacks",
      now: NOW,
    });
    expect(outcome.allocation.status).toBe("SHORT_PICKED");
    expect(outcome.released).toBe(5);
    expect(order.status).toBe("IN_PROGRESS");
  });

  it("completes when every line is picked in full", () => {
    const order = planned(30);
    let line = readyToConfirm(order);
    order.confirmAllocation({ allocationId: line.id, actualUnits: 20, now: NOW });
    line = order.currentAllocation()!;
    order.verifyLocation(line.id, qrFor(line));
    order.verifyLot(line.id, line.lotNumber);
    order.confirmAllocation({ allocationId: line.id, actualUnits: 10, now: NOW });

    expect(order.status).toBe("COMPLETED");
    expect(order.pickedUnits).toBe(30);
    expect(order.shortageUnits).toBe(0);
    expect(order.currentAllocation()).toBeUndefined();
  });

  it("ends PARTIALLY_PICKED when the total falls short", () => {
    const order = planned(30);
    let line = readyToConfirm(order);
    order.confirmAllocation({ allocationId: line.id, actualUnits: 18, reason: "torn", now: NOW });
    line = order.currentAllocation()!;
    order.verifyLocation(line.id, qrFor(line));
    order.verifyLot(line.id, line.lotNumber);
    order.confirmAllocation({ allocationId: line.id, actualUnits: 10, now: NOW });

    expect(order.status).toBe("PARTIALLY_PICKED");
    expect(order.pickedUnits).toBe(28);
    expect(order.shortageUnits).toBe(2);
  });

  it("cancels open allocations and keeps picked history", () => {
    const order = planned(30);
    const line = readyToConfirm(order);
    order.confirmAllocation({ allocationId: line.id, actualUnits: 20, now: NOW });
    order.cancel({ reason: "line stopped", now: NOW });

    expect(order.status).toBe("CANCELLED");
    expect(order.allocations.map((item) => item.status)).toEqual(["PICKED", "CANCELLED"]);
    expect(order.openReservations()).toHaveLength(0);
  });

  it("cannot cancel a completed pick", () => {
    const order = planned(20, [stockLot({ lotNumber: "LOT-A", quantityUnits: 20 })]);
    const line = readyToConfirm(order);
    order.confirmAllocation({ allocationId: line.id, actualUnits: 20, now: NOW });
    expect(() => order.cancel({ now: NOW })).toThrowError(/completed pick cannot be cancelled/);
  });

  it("blocks a replan once the picker has started verifying", () => {
    const order = planned(30);
    readyToConfirm(order);
    expect(() =>
      order.applyPlan({
        plan: { materialId: "cocoa", requestedUnits: 30, allocatedUnits: 30, shortageUnits: 0, lines: [] },
        lines: [],
        idFor: nextId,
      }),
    ).toThrowError(/Finish or release the current lot/);
  });
});
