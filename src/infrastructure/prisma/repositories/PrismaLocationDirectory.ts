import type { Prisma } from "@prisma/client";
import type {
  ILocationDirectory,
  ResolvedLocation,
  ZoneLotSummary,
} from "../../../application/inventory/ports/ILocationDirectory";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import type { LocationQr } from "../../../domain/shared/value-objects/LocationQr";
import { ZoneCapacity } from "../../../domain/inventory/value-objects/ZoneCapacity";

type Tx = Prisma.TransactionClient;

const zoneInclude = { container: { include: { material: true } } } as const;

type ZoneWithMaterial = Prisma.ZoneGetPayload<{ include: typeof zoneInclude }>;

function toResolvedLocation(zone: ZoneWithMaterial): ResolvedLocation {
  const { container } = zone;
  const material = container.material;
  return {
    zoneId: zone.id,
    zoneNumber: zone.number,
    qrZoneCode: zone.qrZoneCode,
    zoneDisplayName: zone.displayName,
    containerId: container.id,
    containerCode: container.code,
    materialId: material.id,
    materialSku: material.sku,
    materialName: material.name,
    packageType: material.packageType,
    displayUnit: material.displayUnit,
    isActive: zone.isActive && container.isActive && material.isActive,
    isBlocked: zone.isBlocked,
  };
}

export class PrismaLocationDirectory implements ILocationDirectory {
  constructor(private readonly tx: Tx) {}

  async resolveQr(qr: LocationQr, options?: { allowBlocked?: boolean }): Promise<ResolvedLocation> {
    const label = await this.tx.locationQrCode.findUnique({
      where: { payload: qr.payload },
      include: { zone: { include: zoneInclude } },
    });

    if (!label || label.status !== "ACTIVE") {
      throw new DomainError("LOCATION_QR_NOT_FOUND", undefined, { payload: qr.payload });
    }
    if (label.schemaVersion !== "V1" || label.qrType !== "LOCATION") {
      throw new DomainError("INVALID_QR", undefined, { payload: qr.payload });
    }

    const location = toResolvedLocation(label.zone);
    // The label text and the database must agree; a mismatch means a relabelled
    // or reassigned zone and must not be trusted.
    if (!qr.matches({ materialSku: location.materialSku, containerCode: location.containerCode, qrZoneCode: location.qrZoneCode })) {
      throw new DomainError("INVALID_QR", undefined, { payload: qr.payload });
    }
    if (!location.isActive || (location.isBlocked && !options?.allowBlocked)) {
      throw new DomainError("LOCATION_INACTIVE", undefined, {
        zoneId: location.zoneId,
        isBlocked: location.isBlocked,
      });
    }
    return location;
  }

  async findZoneById(zoneId: string) {
    const zone = await this.tx.zone.findUnique({ where: { id: zoneId }, include: zoneInclude });
    return zone ? toResolvedLocation(zone) : null;
  }

  async capacityOf(zoneId: string, options?: { excludeSessionId?: string; now?: Date }) {
    const now = options?.now ?? new Date();
    const zone = await this.tx.zone.findUnique({ where: { id: zoneId }, include: zoneInclude });
    if (!zone) throw new DomainError("ZONE_NOT_FOUND", undefined, { zoneId });

    const [stored, inboundHolds, transferHolds] = await Promise.all([
      this.tx.lotStockLine.aggregate({ where: { zoneId }, _sum: { quantityUnits: true } }),
      this.tx.zoneReservation.aggregate({
        where: {
          zoneId,
          status: "ACTIVE",
          expiresAt: { gt: now },
          ...(options?.excludeSessionId ? { sessionId: { not: options.excludeSessionId } } : {}),
        },
        _sum: { reservedUnits: true },
      }),
      this.tx.transferReservation.aggregate({
        where: { zoneId, type: "DESTINATION_CAPACITY", status: "ACTIVE", expiresAt: { gt: now } },
        _sum: { quantityUnits: true },
      }),
    ]);

    const location = toResolvedLocation(zone);
    return ZoneCapacity.from({
      zoneId: zone.id,
      containerId: location.containerId,
      containerCode: location.containerCode,
      materialId: location.materialId,
      materialSku: location.materialSku,
      materialName: location.materialName,
      packageType: location.packageType,
      displayUnit: location.displayUnit,
      zoneNumber: zone.number,
      qrZoneCode: zone.qrZoneCode,
      capacityUnits: zone.capacityUnits,
      currentUnits: stored._sum.quantityUnits ?? 0,
      reservedUnits: (inboundHolds._sum.reservedUnits ?? 0) + (transferHolds._sum.quantityUnits ?? 0),
      isActive: location.isActive,
      isBlocked: location.isBlocked,
    });
  }

  async lotsInZone(zoneId: string): Promise<ZoneLotSummary[]> {
    const lines = await this.tx.lotStockLine.findMany({
      where: { zoneId, quantityUnits: { gt: 0 } },
      include: { lot: true },
      orderBy: [{ lot: { expiryAt: "asc" } }, { lot: { lotNumber: "asc" } }],
    });
    return lines.map((line) => ({
      lotId: line.lotId,
      lotNumber: line.lot.lotNumber,
      expiryAt: line.lot.expiryAt,
      quantityUnits: line.quantityUnits,
      reservedUnits: line.reservedUnits,
      status: line.lot.status,
      qcStatus: line.lot.qcStatus,
    }));
  }
}
