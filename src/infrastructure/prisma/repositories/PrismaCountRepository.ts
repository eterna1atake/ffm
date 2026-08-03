import type { Prisma } from "@prisma/client";
import type { CountPlanListItem, ICountRepository } from "../../../application/counting/ports/ICountRepository";
import { CountPlan, type CountPlanProps } from "../../../domain/counting/entities/CountPlan";
import { DomainError } from "../../../domain/shared/errors/DomainError";

type Tx = Prisma.TransactionClient;

const include = {
  tasks: {
    orderBy: { createdAt: "asc" },
    include: {
      zone: { include: { container: true } },
      lines: { include: { lot: true }, orderBy: { createdAt: "asc" } },
    },
  },
} as const;

type Row = Prisma.CountPlanGetPayload<{ include: typeof include }>;

function toProps(row: Row): CountPlanProps {
  return {
    id: row.id,
    planNumber: row.planNumber,
    name: row.name,
    status: row.status,
    varianceThresholdUnits: row.varianceThresholdUnits,
    scheduledAt: row.scheduledAt,
    postedAt: row.postedAt,
    postedBy: row.postedBy,
    cancelledAt: row.cancelledAt,
    createdBy: row.createdBy,
    version: row.version,
    tasks: row.tasks.map((task) => ({
      id: task.id,
      zoneId: task.zoneId,
      qrZoneCode: task.zone.qrZoneCode,
      containerCode: task.zone.container.code,
      status: task.status,
      countedBy: task.countedBy,
      countedAt: task.countedAt,
      version: task.version,
      lines: task.lines.map((line) => ({
        id: line.id,
        lotId: line.lotId,
        lotNumber: line.lot.lotNumber,
        stockLineId: line.stockLineId,
        systemUnits: line.systemUnits,
        countedUnits: line.countedUnits,
        varianceUnits: line.varianceUnits,
        note: line.note,
        approvedBy: line.approvedBy,
        approvedAt: line.approvedAt,
      })),
    })),
  };
}

export class PrismaCountRepository implements ICountRepository {
  constructor(private readonly tx: Tx) {}

  async create(plan: CountPlan, input: { idempotencyKey: string }) {
    const props = plan.snapshot();
    await this.tx.countPlan.create({
      data: {
        id: props.id,
        planNumber: props.planNumber,
        name: props.name,
        status: props.status,
        varianceThresholdUnits: props.varianceThresholdUnits,
        scheduledAt: props.scheduledAt,
        createdBy: props.createdBy,
        version: props.version,
        idempotencyKey: input.idempotencyKey,
        tasks: {
          create: props.tasks.map((task) => ({ id: task.id, zoneId: task.zoneId, status: task.status })),
        },
      },
    });
  }

  async findByIdempotencyKey(key: string) {
    const row = await this.tx.countPlan.findUnique({ where: { idempotencyKey: key }, include });
    return row ? CountPlan.rehydrate(toProps(row)) : null;
  }

  async findById(id: string, options?: { lock?: boolean }) {
    if (options?.lock) {
      await this.tx.$queryRaw`SELECT id FROM CountPlan WHERE id = ${id} FOR UPDATE`;
    }
    const row = await this.tx.countPlan.findUnique({ where: { id }, include });
    return row ? CountPlan.rehydrate(toProps(row)) : null;
  }

  async save(plan: CountPlan, expectedVersion: number) {
    const props = plan.snapshot();
    const affected = await this.tx.countPlan.updateMany({
      where: { id: props.id, version: expectedVersion },
      data: {
        status: props.status,
        postedAt: props.postedAt,
        postedBy: props.postedBy,
        cancelledAt: props.cancelledAt,
        version: { increment: 1 },
      },
    });
    if (affected.count === 0) {
      throw new DomainError("OPTIMISTIC_LOCK_FAILURE", undefined, { countPlanId: props.id, expected: expectedVersion });
    }

    for (const task of props.tasks) {
      await this.tx.countTask.update({
        where: { id: task.id },
        data: { status: task.status, countedBy: task.countedBy, countedAt: task.countedAt },
      });
      for (const line of task.lines) {
        const values = {
          taskId: task.id,
          lotId: line.lotId,
          stockLineId: line.stockLineId,
          systemUnits: line.systemUnits,
          countedUnits: line.countedUnits,
          varianceUnits: line.varianceUnits,
          note: line.note,
          approvedBy: line.approvedBy,
          approvedAt: line.approvedAt,
        };
        await this.tx.countLine.upsert({
          where: { id: line.id },
          update: values,
          create: { id: line.id, ...values },
        });
      }
    }
  }

  async list(query?: { status?: string[]; limit?: number }) {
    const rows = await this.tx.countPlan.findMany({
      where: query?.status?.length ? { status: { in: query.status as Row["status"][] } } : {},
      include: { tasks: { select: { status: true } } },
      orderBy: { scheduledAt: "desc" },
      take: query?.limit ?? 100,
    });
    return rows.map(
      (row): CountPlanListItem => ({
        id: row.id,
        planNumber: row.planNumber,
        name: row.name,
        status: row.status,
        scheduledAt: row.scheduledAt,
        postedAt: row.postedAt,
        taskCount: row.tasks.length,
        countedTaskCount: row.tasks.filter((task) => task.status === "COUNTED").length,
        varianceThresholdUnits: row.varianceThresholdUnits,
      }),
    );
  }

  async setZoneBlocked(input: { zoneIds: string[]; blocked: boolean }) {
    if (!input.zoneIds.length) return;
    await this.tx.zone.updateMany({ where: { id: { in: input.zoneIds } }, data: { isBlocked: input.blocked } });
  }
}
