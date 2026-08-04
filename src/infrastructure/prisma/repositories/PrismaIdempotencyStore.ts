import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import type {
  IIdempotencyStore,
  IdempotencyHit,
} from "../../../application/shared/ports/IIdempotencyStore";
import { DomainError } from "../../../domain/shared/errors/DomainError";

type Tx = Prisma.TransactionClient;

/** Stable hash so key reuse with a different body is detectable. */
function hashPayload(payload: unknown) {
  return createHash("sha256").update(JSON.stringify(payload ?? null)).digest("hex");
}

export class PrismaIdempotencyStore implements IIdempotencyStore {
  constructor(
    private readonly tx: Tx,
    private readonly ttlHours: number,
  ) {}

  async begin<T>(input: {
    scope: string;
    key: string;
    payload: unknown;
    actorId: string;
  }): Promise<IdempotencyHit<T>> {
    const requestHash = hashPayload(input.payload);
    const expiresAt = new Date(Date.now() + this.ttlHours * 3_600_000);

    // `skipDuplicates` compiles to INSERT ... ON CONFLICT DO NOTHING, so a
    // replayed key never raises. That matters on Postgres: a failed statement
    // aborts the whole transaction (25P02), and the replay path below still has
    // reads to do. count === 1 means this caller claimed the key.
    const claimed = await this.tx.idempotencyRecord.createMany({
      data: [
        {
          scope: input.scope,
          key: input.key,
          requestHash,
          status: "IN_FLIGHT",
          actorId: input.actorId,
          expiresAt,
        },
      ],
      skipDuplicates: true,
    });
    if (claimed.count === 1) return { outcome: "PROCEED" };

    const existing = await this.tx.idempotencyRecord.findUniqueOrThrow({
      where: { scope_key: { scope: input.scope, key: input.key } },
    });

    if (existing.requestHash !== requestHash) {
      throw new DomainError("IDEMPOTENCY_CONFLICT", undefined, { scope: input.scope, key: input.key });
    }
    if (existing.status === "COMPLETED") {
      return {
        outcome: "REPLAY",
        response: existing.responseJson as T,
        resourceId: existing.resourceId,
      };
    }
    // Same key, same payload, still running: the client retried before the first
    // attempt committed. Retrying later is safe, replaying now is not.
    throw new DomainError("IDEMPOTENT_REQUEST_IN_FLIGHT", undefined, { scope: input.scope, key: input.key });
  }

  async complete(input: { scope: string; key: string; response: unknown; resourceId?: string | null }) {
    await this.tx.idempotencyRecord.updateMany({
      where: { scope: input.scope, key: input.key },
      data: {
        status: "COMPLETED",
        responseJson: input.response as Prisma.InputJsonValue,
        resourceId: input.resourceId ?? null,
        completedAt: new Date(),
      },
    });
  }

  async abandon(input: { scope: string; key: string }) {
    await this.tx.idempotencyRecord.deleteMany({
      where: { scope: input.scope, key: input.key, status: "IN_FLIGHT" },
    });
  }
}
