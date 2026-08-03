import { describe, expect, it } from "vitest";
import { LocationQr } from "@/src/domain/shared/value-objects/LocationQr";

describe("LocationQr", () => {
  it("parses an approved V1 location payload", () => {
    const qr = LocationQr.parse(" WMS|V1|LOCATION|COCOA-POWDER|CNT-01|ZC ");
    expect(qr.materialSku).toBe("COCOA-POWDER");
    expect(qr.containerCode).toBe("CNT-01");
    expect(qr.zoneLetter).toBe("C");
    expect(qr.zoneNumber).toBe(3);
    expect(qr.qrZoneCode).toBe("ZC");
  });

  it("rejects malformed payloads", () => {
    const invalid = [
      "",
      "WMS|V1|LOCATION|COCOA-POWDER|CNT-01",
      "WMS|V2|LOCATION|COCOA-POWDER|CNT-01|ZA",
      "WMS|V1|LOT|COCOA-POWDER|CNT-01|ZA",
      "WMS|V1|LOCATION|COCOA-POWDER|CNT-1|ZA",
      "WMS|V1|LOCATION|COCOA-POWDER|CNT-01|ZG",
      "WMS|V1|LOCATION|cocoa-powder|CNT-01|ZA",
    ];
    for (const payload of invalid) {
      expect(() => LocationQr.parse(payload), payload).toThrowError(/Invalid QR/);
    }
  });

  it("matches against the registered location", () => {
    const qr = LocationQr.build({ materialSku: "REFINED-SUGAR", containerCode: "CNT-04", zoneLetter: "B" });
    expect(qr.matches({ materialSku: "REFINED-SUGAR", containerCode: "CNT-04", qrZoneCode: "ZB" })).toBe(true);
    expect(qr.matches({ materialSku: "REFINED-SUGAR", containerCode: "CNT-05", qrZoneCode: "ZB" })).toBe(false);
    expect(qr.matches({ materialSku: "COCOA-POWDER", containerCode: "CNT-04", qrZoneCode: "ZB" })).toBe(false);
  });
});
