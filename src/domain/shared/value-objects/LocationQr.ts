import { DomainError } from "../errors/DomainError";

const PAYLOAD_PATTERN = /^WMS\|V1\|LOCATION\|[A-Z0-9-]+\|CNT-\d{2}\|Z[A-F]$/;

export type ZoneLetter = "A" | "B" | "C" | "D" | "E" | "F";

/**
 * Printed location label: `WMS|V1|LOCATION|<materialSku>|<containerCode>|Z<A-F>`.
 * Parsing is pure; verifying that the payload is *registered and active* is the
 * repository's job (see ILocationDirectory).
 */
export class LocationQr {
  private constructor(
    readonly payload: string,
    readonly materialSku: string,
    readonly containerCode: string,
    readonly zoneLetter: ZoneLetter,
  ) {}

  static parse(raw: string | null | undefined): LocationQr {
    const payload = String(raw ?? "").trim();
    if (!PAYLOAD_PATTERN.test(payload)) {
      throw new DomainError("INVALID_QR", undefined, { payload });
    }
    const [system, version, type, materialSku, containerCode, zoneCode] = payload.split("|");
    if (system !== "WMS" || version !== "V1" || type !== "LOCATION") {
      throw new DomainError("INVALID_QR", undefined, { payload });
    }
    return new LocationQr(payload, materialSku, containerCode, zoneCode.slice(1) as ZoneLetter);
  }

  static build(input: { materialSku: string; containerCode: string; zoneLetter: ZoneLetter }) {
    return LocationQr.parse(`WMS|V1|LOCATION|${input.materialSku}|${input.containerCode}|Z${input.zoneLetter}`);
  }

  /** 1-based zone number matching `Zone.number`. */
  get zoneNumber() {
    return this.zoneLetter.charCodeAt(0) - 64;
  }

  get qrZoneCode() {
    return `Z${this.zoneLetter}`;
  }

  matches(location: { materialSku: string; containerCode: string; qrZoneCode: string }) {
    return (
      this.materialSku === location.materialSku &&
      this.containerCode === location.containerCode &&
      this.qrZoneCode === location.qrZoneCode
    );
  }

  toString() {
    return this.payload;
  }
}
