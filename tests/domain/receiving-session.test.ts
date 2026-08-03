import { describe, expect, it } from "vitest";
import {
  ReceivingSession,
  type ReceivingLocation,
} from "@/src/domain/inbound/entities/ReceivingSession";
import { ZoneCapacity } from "@/src/domain/inventory/value-objects/ZoneCapacity";
import { DomainError } from "@/src/domain/shared/errors/DomainError";

const STARTED_AT = new Date("2026-08-03T02:00:00Z");
const EXPIRES_AT = new Date("2026-08-03T02:15:00Z");

function location(overrides: Partial<ReceivingLocation> = {}): ReceivingLocation {
  return {
    zoneId: "zone-cnt-01-a",
    zoneNumber: 1,
    qrZoneCode: "ZA",
    containerId: "CNT-01",
    containerCode: "CNT-01",
    materialId: "cocoa",
    materialSku: "COCOA-POWDER",
    materialName: "Cocoa Powder",
    packageType: "SACK",
    unit: "Sacks",
    capacityUnits: 30,
    currentUnits: 0,
    reservedUnits: 0,
    remainingUnits: 30,
    status: "EMPTY",
    existingLots: [],
    qrValue: "WMS|V1|LOCATION|COCOA-POWDER|CNT-01|ZA",
    ...overrides,
  };
}

function capacity(remaining = 30) {
  return ZoneCapacity.from({
    zoneId: "zone-cnt-01-a",
    containerId: "CNT-01",
    containerCode: "CNT-01",
    materialId: "cocoa",
    materialSku: "COCOA-POWDER",
    materialName: "Cocoa Powder",
    packageType: "SACK",
    displayUnit: "Sacks",
    zoneNumber: 1,
    qrZoneCode: "ZA",
    capacityUnits: 30,
    currentUnits: 30 - remaining,
    reservedUnits: 0,
    isActive: true,
    isBlocked: false,
  });
}

function session(overrides: { location?: ReceivingLocation } = {}) {
  return ReceivingSession.start({
    id: "session-1",
    userId: "receiver",
    location: overrides.location ?? location(),
    reservationExpiresAt: EXPIRES_AT,
    startedAt: STARTED_AT,
  });
}

function completeDetails(target: ReceivingSession) {
  return target.enterDetails({
    supplierName: "  Dairy Co  ",
    supplierLotNumber: " mp-260803-a ",
    expiryAt: new Date("2027-02-01T00:00:00Z"),
    quantityUnits: 20,
    note: "pallet 3",
  });
}

describe("ReceivingSession", () => {
  it("starts at ENTER_DETAILS and refuses a full zone", () => {
    expect(session().step).toBe("ENTER_DETAILS");
    expect(() => session({ location: location({ remainingUnits: 0 }) })).toThrowError(/no remaining capacity/);
  });

  it("normalises supplier and lot input", () => {
    const target = completeDetails(session());
    expect(target.supplierName).toBe("Dairy Co");
    expect(target.supplierLotNumber).toBe("MP-260803-A");
    expect(target.note).toBe("pallet 3");
  });

  it("returns to ENTER_DETAILS whenever details are saved", () => {
    const target = completeDetails(session()).moveToReview(capacity());
    expect(target.step).toBe("REVIEW");
    target.enterDetails({ quantityUnits: 5 });
    expect(target.step).toBe("ENTER_DETAILS");
  });

  it("requires every field before REVIEW", () => {
    const target = session();
    expect(() => target.moveToReview(capacity())).toThrowError(/Supplier is required/);

    target.enterDetails({ supplierName: "Dairy Co" });
    expect(() => target.moveToReview(capacity())).toThrowError(/Lot number is required/);

    target.enterDetails({ supplierLotNumber: "MP-1" });
    expect(() => target.moveToReview(capacity())).toThrowError(/Expiry date is required/);

    target.enterDetails({ expiryAt: new Date("2027-01-01T00:00:00Z") });
    expect(() => target.moveToReview(capacity())).toThrowError(/whole number greater than zero/);

    target.enterDetails({ quantityUnits: 10 });
    expect(target.moveToReview(capacity()).step).toBe("REVIEW");
  });

  it("rejects an expiry date at or before the receiving date", () => {
    const target = session().enterDetails({
      supplierName: "Dairy Co",
      supplierLotNumber: "MP-1",
      expiryAt: STARTED_AT,
      quantityUnits: 10,
    });
    expect(() => target.moveToReview(capacity())).toThrowError(/must be after the receiving date/);
  });

  it("rejects a quantity beyond the freshly measured capacity", () => {
    const target = completeDetails(session());
    expect(() => target.moveToReview(capacity(5))).toThrowError(/remaining capacity/);
  });

  it("rejects details longer than the allowed length", () => {
    expect(() => session().enterDetails({ supplierName: "x".repeat(151) })).toThrowError(/150 characters/);
    expect(() => session().enterDetails({ note: "x".repeat(501) })).toThrowError(/500 characters/);
  });

  it("fails once the capacity hold has expired", () => {
    const target = session();
    expect(() => target.assertReservationValid(new Date("2026-08-03T02:16:00Z"))).toThrowError(/expired/);
    expect(() => target.assertReservationValid(new Date("2026-08-03T02:10:00Z"))).not.toThrow();
  });

  it("locks the session after completion and after cancellation", () => {
    const completed = completeDetails(session()).complete(new Date("2026-08-03T02:10:00Z"));
    expect(completed.status).toBe("COMPLETED");
    expect(() => completed.enterDetails({ quantityUnits: 1 })).toThrowError(/already been completed or cancelled/);

    const cancelled = session().cancel(new Date("2026-08-03T02:10:00Z"));
    expect(cancelled.status).toBe("CANCELLED");
    expect(() => cancelled.complete(new Date("2026-08-03T02:11:00Z"))).toThrowError(DomainError);
  });

  it("exposes confirmed details only after validation passes", () => {
    const target = completeDetails(session()).moveToReview(capacity());
    expect(target.confirmedDetails()).toMatchObject({
      supplierName: "Dairy Co",
      supplierLotNumber: "MP-260803-A",
      quantityUnits: 20,
      unit: "Sacks",
    });
  });

  it("refreshes the snapshot from live capacity", () => {
    const target = session();
    target.refreshCapacity(capacity(12));
    expect(target.location.remainingUnits).toBe(12);
    expect(target.location.currentUnits).toBe(18);
  });
});
