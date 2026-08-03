import type { Prisma } from "@prisma/client";
import type { AuditEntry, IAuditLogger } from "../../../application/shared/ports/IAuditLogger";

type Tx = Prisma.TransactionClient;

export class PrismaAuditLogger implements IAuditLogger {
  constructor(private readonly tx: Tx) {}

  async record(entry: AuditEntry) {
    await this.tx.auditLog.create({
      data: {
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId,
        actorId: entry.actor.id,
        actorRole: entry.actor.role,
        details: (entry.details ?? {}) as Prisma.InputJsonValue,
      },
    });
  }
}
