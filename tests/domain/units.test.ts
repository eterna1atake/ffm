import { describe, expect, it } from "vitest";
import { Units } from "@/src/domain/shared/value-objects/Units";
import { hasRole, requireRole, type Actor } from "@/src/domain/shared/value-objects/Actor";

describe("Units", () => {
  it("accepts whole non-negative amounts only", () => {
    expect(Units.of(0).value).toBe(0);
    expect(Units.of("12").value).toBe(12);
    expect(() => Units.of(-1)).toThrowError(/whole number/);
    expect(() => Units.of(1.5)).toThrowError(/whole number/);
    expect(() => Units.of(undefined)).toThrowError(/whole number/);
    expect(() => Units.positive(0)).toThrowError(/greater than zero/);
  });

  it("keeps arithmetic exact and bounded", () => {
    expect(Units.of(7).plus(Units.of(5)).value).toBe(12);
    expect(Units.of(7).minus(Units.of(5)).value).toBe(2);
    expect(Units.of(5).minusOrZero(Units.of(7)).value).toBe(0);
    expect(() => Units.of(5).minus(Units.of(7))).toThrowError(/below zero/);
    expect(Units.of(5).min(Units.of(7)).value).toBe(5);
  });
});

describe("role checks", () => {
  const actor = (role: Actor["role"]): Actor => ({ id: "u1", displayName: "u1", role });

  it("lets admin do everything", () => {
    expect(hasRole(actor("ADMIN"), ["QC_INSPECTOR"])).toBe(true);
    expect(hasRole(actor("ADMIN"), ["RECEIVER"])).toBe(true);
  });

  it("lets a supervisor cover the operational roles", () => {
    expect(hasRole(actor("SUPERVISOR"), ["RECEIVER"])).toBe(true);
    expect(hasRole(actor("SUPERVISOR"), ["WAREHOUSE_OPERATOR"])).toBe(true);
  });

  it("keeps operational roles separate", () => {
    expect(hasRole(actor("RECEIVER"), ["QC_INSPECTOR"])).toBe(false);
    expect(() => requireRole(actor("RECEIVER"), ["QC_INSPECTOR"], "INSPECTOR_PERMISSION_REQUIRED")).toThrowError(
      /not allowed/,
    );
  });
});
