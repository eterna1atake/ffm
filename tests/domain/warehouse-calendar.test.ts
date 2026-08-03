import { describe, expect, it } from "vitest";
import { WarehouseCalendar } from "@/src/domain/shared/services/WarehouseCalendar";

const calendar = new WarehouseCalendar("Asia/Bangkok");

describe("WarehouseCalendar", () => {
  it("compares whole warehouse days, not instants", () => {
    // 23:30 UTC is already the next calendar day in Bangkok (UTC+7).
    expect(calendar.dateKey(new Date("2026-07-30T23:30:00Z"))).toBe("2026-07-31");
    expect(calendar.daysUntil(new Date("2026-08-01T00:30:00Z"), new Date("2026-07-31T23:30:00Z"))).toBe(0);
  });

  it("treats a lot expiring today as not pickable", () => {
    const now = new Date("2026-07-31T06:00:00Z");
    expect(calendar.isPickable(new Date("2026-07-31T16:00:00Z"), now)).toBe(false);
    expect(calendar.isPickable(new Date("2026-08-01T16:00:00Z"), now)).toBe(true);
  });

  it("treats a missing expiry as not pickable", () => {
    expect(calendar.isPickable(null, new Date("2026-07-31T06:00:00Z"))).toBe(false);
  });

  it("classifies expiry state", () => {
    const now = new Date("2026-07-31T06:00:00Z");
    expect(calendar.state(new Date("2026-07-20T06:00:00Z"), now)).toBe("EXPIRED");
    // 16:00Z is 23:00 in Bangkok — still the same warehouse day as `now`.
    expect(calendar.state(new Date("2026-07-31T16:00:00Z"), now)).toBe("EXPIRING_TODAY");
    expect(calendar.state(new Date("2026-08-10T06:00:00Z"), now)).toBe("EXPIRING_SOON");
    expect(calendar.state(new Date("2026-10-10T06:00:00Z"), now)).toBe("NORMAL");
  });

  it("counts days already expired", () => {
    expect(calendar.daysExpired(new Date("2026-07-28T06:00:00Z"), new Date("2026-07-31T06:00:00Z"))).toBe(3);
    expect(calendar.daysExpired(new Date("2026-08-28T06:00:00Z"), new Date("2026-07-31T06:00:00Z"))).toBe(0);
  });
});
