import { describe, expect, it } from "vitest";
import { ZoneCapacity } from "@/src/domain/inventory/value-objects/ZoneCapacity";
import { DomainError } from "@/src/domain/shared/errors/DomainError";

function capacity(overrides: Partial<Parameters<typeof ZoneCapacity.from>[0]> = {}) {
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
    currentUnits: 0,
    reservedUnits: 0,
    isActive: true,
    isBlocked: false,
    ...overrides,
  });
}

describe("ZoneCapacity", () => {
  it("subtracts stored and reserved units from capacity", () => {
    const zone = capacity({ currentUnits: 10, reservedUnits: 5 });
    expect(zone.remaining.value).toBe(15);
    expect(zone.utilizationPercentage).toBe(33);
  });

  it("never reports negative remaining capacity", () => {
    expect(capacity({ currentUnits: 40, reservedUnits: 5 }).remaining.value).toBe(0);
  });

  it("accepts a receipt that fits", () => {
    expect(() => capacity({ currentUnits: 10 }).assertReceivable(20)).not.toThrow();
  });

  it("rejects a receipt over the remaining capacity with actionable details", () => {
    try {
      capacity({ currentUnits: 25 }).assertReceivable(10);
      throw new Error("expected ZONE_CAPACITY_EXCEEDED");
    } catch (error) {
      expect(DomainError.is(error)).toBe(true);
      const domainError = error as DomainError;
      expect(domainError.code).toBe("ZONE_CAPACITY_EXCEEDED");
      expect(domainError.details).toMatchObject({ requestedUnits: 10, remainingUnits: 5, unit: "Sacks" });
      expect(domainError.message).toContain("Zone A has only 5 Sacks");
    }
  });

  it("rejects receiving into a full, blocked, or inactive zone", () => {
    expect(() => capacity({ currentUnits: 30 }).assertReceivable(1)).toThrowError(/no remaining capacity/);
    expect(() => capacity({ isBlocked: true }).assertReceivable(1)).toThrowError(/not available/);
    expect(() => capacity({ isActive: false }).assertReceivable(1)).toThrowError(/not available/);
  });

  it("rejects a fractional or zero quantity", () => {
    expect(() => capacity().assertReceivable(0)).toThrowError(/greater than zero/);
    expect(() => capacity().assertReceivable(2.5)).toThrowError(/whole number/);
  });

  it("labels cartons and sacks by package type", () => {
    try {
      capacity({ packageType: "CARTON", capacityUnits: 40, currentUnits: 39 }).assertReceivable(5);
    } catch (error) {
      expect((error as DomainError).message).toContain("1 Carton");
    }
  });
});
