import type { WarehouseCalendar } from "../../domain/shared/services/WarehouseCalendar";
import type { Actor } from "../../domain/shared/value-objects/Actor";
import type { IClock, IIdGenerator } from "./ports/IClock";
import type { UnitOfWork } from "./ports/IUnitOfWork";

export type WarehouseConfig = {
  timeZone: string;
  receivingSessionTtlMinutes: number;
  pickReservationTtlMinutes: number;
  transferReservationTtlMinutes: number;
  idempotencyTtlHours: number;
};

/**
 * Everything a use case is allowed to depend on: one transaction's repositories
 * plus injected time/id/config. Nothing framework specific, nothing Prisma.
 *
 * The runner in `infrastructure/di/container.ts` builds this per request, which
 * is why use cases are plain functions and stay trivially unit-testable.
 */
export type UseCaseContext = {
  readonly uow: UnitOfWork;
  readonly actor: Actor;
  readonly clock: IClock;
  readonly ids: IIdGenerator;
  readonly calendar: WarehouseCalendar;
  readonly config: WarehouseConfig;
};

export function minutesFromNow(now: Date, minutes: number) {
  return new Date(now.getTime() + minutes * 60_000);
}
