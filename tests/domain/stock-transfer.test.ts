import { describe, expect, it } from "vitest";
import { StockTransfer, type TransferEndpoint } from "@/src/domain/transfer/entities/StockTransfer";
import { ZoneCapacity } from "@/src/domain/inventory/value-objects/ZoneCapacity";
import { LocationQr } from "@/src/domain/shared/value-objects/LocationQr";

const NOW = new Date("2026-08-03T04:00:00Z");

function transfer(quantityUnits = 5) {
  return StockTransfer.create({
    id: "trf-1",
    transferNumber: "TRF-20260803-AAA111",
    materialId: "sugar",
    materialSku: "REFINED-SUGAR",
    materialName: "Refined Sugar",
    displayUnit: "Sacks",
    quantityUnits,
    createdBy: "operator",
  });
}

function endpoint(zone: "A" | "B" | "C"): TransferEndpoint {
  return {
    zoneId: `zone-cnt-04-${zone.toLowerCase()}`,
    zoneNumber: zone.charCodeAt(0) - 64,
    qrZoneCode: `Z${zone}`,
    containerId: "CNT-04",
    containerCode: "CNT-04",
  };
}

const qr = (zone: "A" | "B" | "C", sku = "REFINED-SUGAR") =>
  LocationQr.build({ materialSku: sku, containerCode: "CNT-04", zoneLetter: zone });

function capacity(overrides: { currentUnits?: number; capacityUnits?: number; materialId?: string } = {}) {
  return ZoneCapacity.from({
    zoneId: "zone-cnt-04-b",
    containerId: "CNT-04",
    containerCode: "CNT-04",
    materialId: overrides.materialId ?? "sugar",
    materialSku: "REFINED-SUGAR",
    materialName: "Refined Sugar",
    packageType: "SACK",
    displayUnit: "Sacks",
    zoneNumber: 2,
    qrZoneCode: "ZB",
    capacityUnits: overrides.capacityUnits ?? 30,
    currentUnits: overrides.currentUnits ?? 0,
    reservedUnits: 0,
    isActive: true,
    isBlocked: false,
  });
}

function verified(quantityUnits = 5) {
  const target = transfer(quantityUnits);
  target.verifySource({ endpoint: endpoint("A"), scanned: qr("A"), zoneMaterialId: "sugar" });
  target.selectLot({
    stockLineId: "line-1",
    lotId: "lot-1",
    lotNumber: "SG-JAN",
    zoneId: endpoint("A").zoneId,
    availableUnits: 20,
  });
  target.verifyDestination({ endpoint: endpoint("B"), scanned: qr("B"), capacity: capacity() });
  return target;
}

describe("StockTransfer", () => {
  it("walks the scan sequence to READY_TO_CONFIRM", () => {
    const target = verified();
    expect(target.status).toBe("DESTINATION_VERIFIED");
    target.markReserved(new Date(NOW.getTime() + 1_800_000));
    expect(target.status).toBe("RESERVED");
    target.verifyLot("sg-jan");
    expect(target.status).toBe("READY_TO_CONFIRM");
    target.complete({ actorId: "operator", now: NOW });
    expect(target.status).toBe("COMPLETED");
  });

  it("refuses a source zone holding another material", () => {
    expect(() =>
      transfer().verifySource({ endpoint: endpoint("A"), scanned: qr("A"), zoneMaterialId: "cocoa" }),
    ).toThrowError(/assigned to another material/);
  });

  it("refuses a label for another material", () => {
    expect(() =>
      transfer().verifySource({ endpoint: endpoint("A"), scanned: qr("A", "COCOA-POWDER"), zoneMaterialId: "sugar" }),
    ).toThrowError(/another material/);
  });

  it("requires a lot before the destination scan", () => {
    const target = transfer();
    target.verifySource({ endpoint: endpoint("A"), scanned: qr("A"), zoneMaterialId: "sugar" });
    expect(() =>
      target.verifyDestination({ endpoint: endpoint("B"), scanned: qr("B"), capacity: capacity() }),
    ).toThrowError(/Select the source lot/);
  });

  it("refuses a lot from a different zone or with too little stock", () => {
    const target = transfer();
    target.verifySource({ endpoint: endpoint("A"), scanned: qr("A"), zoneMaterialId: "sugar" });
    expect(() =>
      target.selectLot({
        stockLineId: "l",
        lotId: "lot",
        lotNumber: "X",
        zoneId: "zone-cnt-04-c",
        availableUnits: 20,
      }),
    ).toThrowError(/not stored in the scanned source zone/);
    expect(() =>
      target.selectLot({ stockLineId: "l", lotId: "lot", lotNumber: "X", zoneId: endpoint("A").zoneId, availableUnits: 2 }),
    ).toThrowError(/Only 2 Sacks are available/);
  });

  it("refuses the source zone as destination", () => {
    const target = transfer();
    target.verifySource({ endpoint: endpoint("A"), scanned: qr("A"), zoneMaterialId: "sugar" });
    target.selectLot({
      stockLineId: "line-1",
      lotId: "lot-1",
      lotNumber: "SG-JAN",
      zoneId: endpoint("A").zoneId,
      availableUnits: 20,
    });
    expect(() =>
      target.verifyDestination({ endpoint: endpoint("A"), scanned: qr("A"), capacity: capacity() }),
    ).toThrowError(/must be different/);
  });

  it("refuses a destination without room", () => {
    const target = transfer(10);
    target.verifySource({ endpoint: endpoint("A"), scanned: qr("A"), zoneMaterialId: "sugar" });
    target.selectLot({
      stockLineId: "line-1",
      lotId: "lot-1",
      lotNumber: "SG-JAN",
      zoneId: endpoint("A").zoneId,
      availableUnits: 20,
    });
    expect(() =>
      target.verifyDestination({ endpoint: endpoint("B"), scanned: qr("B"), capacity: capacity({ currentUnits: 25 }) }),
    ).toThrowError(/remaining capacity/);
  });

  it("cannot confirm without reserving and verifying the lot", () => {
    const target = verified();
    expect(() => target.complete({ actorId: "op", now: NOW })).toThrowError(/Cannot confirm/);
    target.markReserved(new Date(NOW.getTime() + 1_800_000));
    expect(() => target.complete({ actorId: "op", now: NOW })).toThrowError(/Cannot confirm/);
  });

  it("rejects the wrong lot number", () => {
    const target = verified();
    target.markReserved(new Date(NOW.getTime() + 1_800_000));
    expect(() => target.verifyLot("SG-NOV")).toThrowError(/Expected SG-JAN/);
  });

  it("fails once the reservation window has closed", () => {
    const target = verified();
    target.markReserved(new Date(NOW.getTime() - 1_000));
    expect(() => target.verifyLot("SG-JAN")).not.toThrow();
    expect(() => target.complete({ actorId: "op", now: NOW })).toThrowError(/expired/);
  });

  it("expires only an active reservation", () => {
    const target = verified();
    expect(target.expireReservation().status).toBe("DESTINATION_VERIFIED");
    target.markReserved(new Date(NOW.getTime() + 1_000));
    expect(target.expireReservation().status).toBe("RESERVATION_EXPIRED");
  });

  it("cannot cancel a completed transfer", () => {
    const target = verified();
    target.markReserved(new Date(NOW.getTime() + 1_800_000));
    target.verifyLot("SG-JAN");
    target.complete({ actorId: "op", now: NOW });
    expect(() => target.cancel({ reason: "x" })).toThrowError(/completed transfer cannot be cancelled/);
  });
});
