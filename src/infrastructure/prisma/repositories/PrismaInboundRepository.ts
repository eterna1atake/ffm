import { Prisma } from "@prisma/client";
import type {
  IInboundRepository,
  PersistedReceipt,
} from "../../../application/inbound/ports/IInboundRepository";
import type {
  ReceivingSession,
  ReceivingSessionProps,
} from "../../../domain/inbound/entities/ReceivingSession";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import { asJson, toPersistedReceipt, toReceivingSession } from "../mappers/InboundMapper";

type Tx = Prisma.TransactionClient;

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

export class PrismaInboundRepository implements IInboundRepository {
  constructor(private readonly tx: Tx) {}

  async createSession(session: ReceivingSession) {
    const props = session.snapshot();
    try {
      await this.tx.receivingSession.create({
        data: {
          id: props.id,
          userId: props.userId,
          materialId: props.location.materialId,
          containerId: props.location.containerId,
          zoneId: props.location.zoneId,
          step: props.step,
          status: props.status,
          // NULL once the session closes, so the unique index only constrains
          // open sessions — one per user, enforced by the database.
          activeKey: props.userId,
          supplierName: props.supplierName,
          supplierLotNumber: props.supplierLotNumber,
          expiryAt: props.expiryAt,
          quantityUnits: props.quantityUnits,
          unit: props.unit,
          note: props.note,
          locationSnapshot: asJson(props.location),
          reservationExpiresAt: props.reservationExpiresAt,
          startedAt: props.startedAt,
          version: props.version,
        },
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new DomainError("RECEIPT_IN_PROGRESS", undefined, { userId: props.userId });
      }
      throw error;
    }
  }

  async findSessionById(id: string, options?: { lock?: boolean }) {
    if (options?.lock) {
      await this.tx.$queryRaw`SELECT "id" FROM "ReceivingSession" WHERE "id" = ${id} FOR UPDATE`;
    }
    const row = await this.tx.receivingSession.findUnique({ where: { id } });
    return row ? toReceivingSession(row) : null;
  }

  async findActiveSessionByUser(userId: string) {
    const row = await this.tx.receivingSession.findFirst({
      where: { userId, status: "ACTIVE" },
      orderBy: { startedAt: "desc" },
    });
    return row ? toReceivingSession(row) : null;
  }

  async saveSession(session: ReceivingSession, expectedVersion: number) {
    const props = session.snapshot();
    const affected = await this.tx.receivingSession.updateMany({
      where: { id: props.id, version: expectedVersion },
      data: {
        step: props.step,
        status: props.status,
        supplierName: props.supplierName,
        supplierLotNumber: props.supplierLotNumber,
        expiryAt: props.expiryAt,
        quantityUnits: props.quantityUnits,
        unit: props.unit,
        note: props.note,
        locationSnapshot: asJson(props.location),
        version: { increment: 1 },
      },
    });
    if (affected.count === 0) {
      throw new DomainError("OPTIMISTIC_LOCK_FAILURE", undefined, {
        sessionId: props.id,
        expected: expectedVersion,
      });
    }
  }

  async closeSession(input: {
    session: ReceivingSessionProps;
    expectedVersion: number;
    outcomeReceiptId: string;
  }) {
    const affected = await this.tx.receivingSession.updateMany({
      where: { id: input.session.id, version: input.expectedVersion, status: "ACTIVE" },
      data: {
        status: input.session.status,
        step: input.session.step,
        supplierName: input.session.supplierName,
        supplierLotNumber: input.session.supplierLotNumber,
        expiryAt: input.session.expiryAt,
        quantityUnits: input.session.quantityUnits,
        note: input.session.note,
        locationSnapshot: asJson(input.session.location),
        endedAt: input.session.endedAt,
        activeKey: null,
        outcomeReceiptId: input.outcomeReceiptId,
        version: { increment: 1 },
      },
    });
    if (affected.count === 0) {
      throw new DomainError("RECEIPT_LOCKED", undefined, { sessionId: input.session.id });
    }
  }

  async upsertLot(input: {
    materialId: string;
    lotNumber: string;
    supplierName: string | null;
    expiryAt: Date;
    receivedAt: Date;
  }) {
    const existing = await this.tx.lot.findUnique({
      where: { materialId_lotNumber: { materialId: input.materialId, lotNumber: input.lotNumber } },
    });

    if (existing) {
      // A second delivery of the same supplier lot must not silently rewrite the
      // shelf life that QC and FEFO already rely on.
      if (existing.expiryAt.getTime() !== input.expiryAt.getTime()) {
        throw new DomainError(
          "EXPIRY_INVALID",
          `Lot ${input.lotNumber} already exists with a different expiry date.`,
          {
            lotNumber: input.lotNumber,
            existingExpiryAt: existing.expiryAt.toISOString(),
            submittedExpiryAt: input.expiryAt.toISOString(),
          },
        );
      }
      // A top-up delivery brings uninspected units into a lot that may already be
      // READY_PICK. Quarantining the whole lot until the new QC order clears is the
      // only safe option — mixed inspected/uninspected units in one balance cannot
      // be told apart. Same behaviour as rm-wms.
      const requarantined = await this.tx.lot.update({
        where: { id: existing.id },
        data: {
          status: "PENDING_QC",
          qcStatus: "PENDING",
          qcCompletedAt: null,
          supplierName: input.supplierName ?? existing.supplierName,
          version: { increment: 1 },
        },
        select: { version: true },
      });
      return { lotId: existing.id, created: false, version: requarantined.version };
    }

    const created = await this.tx.lot.create({
      data: {
        materialId: input.materialId,
        lotNumber: input.lotNumber,
        supplierName: input.supplierName,
        expiryAt: input.expiryAt,
        receivedAt: input.receivedAt,
        status: "PENDING_QC",
        qcStatus: "PENDING",
      },
    });
    return { lotId: created.id, created: true, version: created.version };
  }

  async createReceipt(input: Parameters<IInboundRepository["createReceipt"]>[0]): Promise<PersistedReceipt> {
    // Read first: the receipt is created with its lines in one nested write, which
    // `skipDuplicates` cannot express, and a raised unique violation would abort
    // the Postgres transaction before the replay could be read back.
    const replay = await this.tx.inboundReceipt.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (replay) return toPersistedReceipt(replay);

    try {
      const row = await this.tx.inboundReceipt.create({
        data: {
          id: input.id,
          receiptNumber: input.receiptNumber,
          status: input.status,
          materialId: input.materialId,
          zoneId: input.zoneId,
          supplierName: input.supplierName,
          supplierLotNumber: input.supplierLotNumber,
          expiryAt: input.expiryAt,
          quantityUnits: input.quantityUnits,
          unit: input.unit,
          remark: input.remark,
          locationSnapshot: asJson(input.locationSnapshot),
          receivedAt: input.receivedAt,
          receivedBy: input.receivedBy,
          completedAt: input.completedAt,
          idempotencyKey: input.idempotencyKey,
          ...(input.line
            ? {
                lines: {
                  create: {
                    materialId: input.materialId,
                    lotId: input.line.lotId,
                    supplierLotNumber: input.line.supplierLotNumber,
                    expiryAt: input.line.expiryAt,
                    quantityUnits: input.line.quantityUnits,
                    unit: input.line.unit,
                  },
                },
              }
            : {}),
        },
      });
      return toPersistedReceipt(row);
    } catch (error) {
      // The replay is caught by the pre-read above. Reaching here means a genuine
      // concurrent insert, and on Postgres the transaction is already aborted —
      // no read is possible, so the caller must retry (and then hit the pre-read).
      if (isUniqueViolation(error)) {
        throw new DomainError("IDEMPOTENT_REQUEST_IN_FLIGHT", undefined, {
          idempotencyKey: input.idempotencyKey,
        });
      }
      throw error;
    }
  }

  async findReceiptById(id: string) {
    const row = await this.tx.inboundReceipt.findUnique({ where: { id } });
    return row ? toPersistedReceipt(row) : null;
  }

  async listReceipts(input?: { limit?: number }) {
    const rows = await this.tx.inboundReceipt.findMany({
      orderBy: [{ receivedAt: "desc" }, { createdAt: "desc" }],
      take: input?.limit ?? 100,
    });
    return rows.map(toPersistedReceipt);
  }

  async holdZoneCapacity(input: {
    sessionId: string;
    zoneId: string;
    reservedUnits: number;
    reservedBy: string;
    expiresAt: Date;
  }) {
    await this.tx.zoneReservation.create({
      data: {
        zoneId: input.zoneId,
        sessionId: input.sessionId,
        reservedUnits: input.reservedUnits,
        reservedBy: input.reservedBy,
        expiresAt: input.expiresAt,
        status: "ACTIVE",
      },
    });
  }

  async updateZoneHold(input: { sessionId: string; reservedUnits: number }) {
    await this.tx.zoneReservation.updateMany({
      where: { sessionId: input.sessionId, status: "ACTIVE" },
      data: { reservedUnits: input.reservedUnits },
    });
  }

  async releaseZoneHold(input: { sessionId: string; now: Date }) {
    await this.tx.zoneReservation.updateMany({
      where: { sessionId: input.sessionId, status: "ACTIVE" },
      data: { status: "RELEASED", releasedAt: input.now },
    });
  }

  async expireStaleSessions(input: { now: Date; limit?: number }) {
    const stale = await this.tx.receivingSession.findMany({
      where: { status: "ACTIVE", reservationExpiresAt: { lte: input.now } },
      select: { id: true, zoneId: true },
      take: input.limit ?? 100,
    });
    if (!stale.length) return [];

    const ids = stale.map((session) => session.id);
    await this.tx.zoneReservation.updateMany({
      where: { sessionId: { in: ids }, status: "ACTIVE" },
      data: { status: "EXPIRED", releasedAt: input.now },
    });
    // activeKey → NULL frees the "one open session per user" slot as well.
    await this.tx.receivingSession.updateMany({
      where: { id: { in: ids } },
      data: { status: "CANCELLED", endedAt: input.now, activeKey: null },
    });

    return stale.map((session) => ({ sessionId: session.id, zoneId: session.zoneId }));
  }

  async findActiveZoneHold(input: { sessionId: string; now: Date }) {
    const row = await this.tx.zoneReservation.findFirst({
      where: { sessionId: input.sessionId, status: "ACTIVE", expiresAt: { gt: input.now } },
      select: { id: true, reservedUnits: true },
    });
    return row ?? null;
  }
}
