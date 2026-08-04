import { Prisma } from "@prisma/client";
import type { IStockReader, StockQuery } from "../../../application/inventory/ports/IStockReader";
import { toStockLot, type StockLotRow } from "../mappers/StockLotMapper";

type Tx = Prisma.TransactionClient;

/**
 * FEFO candidates are read with raw SQL for two reasons Prisma cannot express:
 * `SUM` of active transfer holds folded into the row, and `FOR UPDATE` row locks
 * so a reservation cannot be built on a balance another transaction is changing.
 *
 * Filtering by disposition/expiry still happens in the domain (FefoEligibility) —
 * the query only narrows the working set, it does not decide eligibility.
 */
export class PrismaStockReader implements IStockReader {
  constructor(private readonly tx: Tx) {}

  private async query(input: StockQuery) {
    const now = input.now ?? new Date();
    const materialClause = input.materialId ? Prisma.sql` AND lot."materialId" = ${input.materialId}` : Prisma.empty;
    const lotClause = input.lotId ? Prisma.sql` AND lot."id" = ${input.lotId}` : Prisma.empty;
    const lineClause = input.stockLineId ? Prisma.sql` AND line."id" = ${input.stockLineId}` : Prisma.empty;
    const zoneClause = input.zoneId ? Prisma.sql` AND line."zoneId" = ${input.zoneId}` : Prisma.empty;
    // Identifiers are quoted throughout: Postgres folds unquoted names to lower
    // case, and Prisma creates the tables/columns with their camel-case spelling.
    // The lock is a separate primary-key SELECT below because FOR UPDATE cannot
    // be combined with the aggregate join in one statement.
    const rows = await this.tx.$queryRaw<StockLotRow[]>(Prisma.sql`
      SELECT
        line."id"              AS "stockLineId",
        lot."id"               AS "lotId",
        lot."materialId"       AS "materialId",
        material."sku"         AS "materialSku",
        material."name"        AS "materialName",
        material."displayUnit" AS "displayUnit",
        lot."lotNumber"        AS "lotNumber",
        container."id"         AS "containerId",
        container."code"       AS "containerCode",
        zone."id"              AS "zoneId",
        zone."number"          AS "zoneNumber",
        zone."qrZoneCode"      AS "qrZoneCode",
        line."quantityUnits"   AS "quantityUnits",
        line."reservedUnits"   AS "reservedUnits",
        COALESCE(hold."quantityUnits", 0) AS "transferHoldUnits",
        lot."expiryAt"         AS "expiryAt",
        lot."openedExpiryAt"   AS "openedExpiryAt",
        lot."receivedAt"       AS "receivedAt",
        lot."status"           AS "status",
        lot."qcStatus"         AS "qcStatus",
        zone."isBlocked"       AS "zoneBlocked",
        line."version"         AS "version"
      FROM "LotStockLine" line
      INNER JOIN "Lot" lot             ON lot."id" = line."lotId"
      INNER JOIN "Material" material   ON material."id" = lot."materialId"
      INNER JOIN "Zone" zone           ON zone."id" = line."zoneId"
      INNER JOIN "Container" container ON container."id" = zone."containerId"
      LEFT JOIN (
        SELECT "stockLineId", SUM("quantityUnits") AS "quantityUnits"
        FROM "TransferReservation"
        WHERE "type" = 'SOURCE_QUANTITY' AND "status" = 'ACTIVE' AND "expiresAt" > ${now}
        GROUP BY "stockLineId"
      ) hold ON hold."stockLineId" = line."id"
      WHERE line."quantityUnits" > 0
        AND material."isActive" = TRUE
        AND container."isActive" = TRUE
        AND zone."isActive" = TRUE
        ${materialClause}
        ${lotClause}
        ${lineClause}
        ${zoneClause}
      ORDER BY lot."expiryAt" ASC, lot."receivedAt" ASC, lot."lotNumber" ASC, zone."number" ASC
    `);

    if (input.lock && rows.length) {
      await this.tx.$queryRaw(Prisma.sql`
        SELECT "id" FROM "LotStockLine"
        WHERE "id" IN (${Prisma.join(rows.map((row) => row.stockLineId))})
        ORDER BY "id"
        FOR UPDATE
      `);
    }

    return rows.map(toStockLot);
  }

  findPickCandidates(query: StockQuery) {
    return this.query(query);
  }

  async findStockLineById(stockLineId: string, options?: { lock?: boolean }) {
    const [lot] = await this.query({ stockLineId, lock: options?.lock });
    return lot ?? null;
  }

  findStockLinesByLot(lotId: string, options?: { lock?: boolean }) {
    return this.query({ lotId, lock: options?.lock });
  }
}
