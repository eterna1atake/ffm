import type { LocationQr } from "../../../domain/shared/value-objects/LocationQr";
import type { ZoneCapacity } from "../../../domain/inventory/value-objects/ZoneCapacity";

export type ResolvedLocation = {
  zoneId: string;
  zoneNumber: number;
  qrZoneCode: string;
  zoneDisplayName: string;
  containerId: string;
  containerCode: string;
  materialId: string;
  materialSku: string;
  materialName: string;
  packageType: "SACK" | "CARTON";
  displayUnit: string;
  isActive: boolean;
  isBlocked: boolean;
};

export type ZoneLotSummary = {
  lotId: string;
  lotNumber: string;
  expiryAt: Date;
  quantityUnits: number;
  reservedUnits: number;
  status: string;
  qcStatus: string;
};

/** Read side of the location model: QR label → zone, and zone → live capacity. */
export interface ILocationDirectory {
  /**
   * Resolves an ACTIVE registered label. Throws LOCATION_QR_NOT_FOUND / LOCATION_INACTIVE.
   * `allowBlocked` is for cycle counting, the one operation that is *supposed* to
   * happen inside a blocked zone — everything else must stay out.
   */
  resolveQr(qr: LocationQr, options?: { allowBlocked?: boolean }): Promise<ResolvedLocation>;

  findZoneById(zoneId: string): Promise<ResolvedLocation | null>;

  /**
   * Capacity including active reservations.
   * `excludeSessionId` omits the caller's own hold so an operator editing their
   * own draft is not blocked by it.
   */
  capacityOf(zoneId: string, options?: { excludeSessionId?: string; now?: Date }): Promise<ZoneCapacity>;

  lotsInZone(zoneId: string): Promise<ZoneLotSummary[]>;
}
