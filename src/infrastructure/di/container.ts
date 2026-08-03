import type { TransactionOptions, UnitOfWork } from "../../application/shared/ports/IUnitOfWork";
import type { UseCaseContext } from "../../application/shared/UseCaseContext";
import { WarehouseCalendar } from "../../domain/shared/services/WarehouseCalendar";
import type { Actor } from "../../domain/shared/value-objects/Actor";
import { FefoAllocator } from "../../domain/inventory/services/FefoAllocator";
import { FefoEligibility } from "../../domain/inventory/services/FefoEligibility";
import { loadWarehouseConfig } from "../config/warehouse-config";
import { prisma } from "../prisma/client";
import { PrismaUnitOfWorkRunner } from "../prisma/unit-of-work";
import { SystemClock, UuidIdGenerator } from "../system/SystemClock";

const config = loadWarehouseConfig();
const calendar = new WarehouseCalendar(config.timeZone);
const clock = new SystemClock();
const ids = new UuidIdGenerator();
const runner = new PrismaUnitOfWorkRunner(prisma, config.idempotencyTtlHours);

/**
 * Composition root. This is the only module that wires infrastructure to the
 * application layer — route handlers import `container`, never a repository.
 */
export const container = {
  config,
  calendar,
  clock,
  ids,
  /** Shared, stateless domain services. */
  fefo: new FefoAllocator(new FefoEligibility(calendar)),

  /** Runs a mutating use case inside one transaction. */
  transaction<T>(actor: Actor, work: (ctx: UseCaseContext) => Promise<T>, options?: TransactionOptions) {
    return runner.run((uow) => work(buildContext(uow, actor)), options);
  },

  /** Runs a read-only use case without opening a transaction. */
  query<T>(actor: Actor, work: (ctx: UseCaseContext) => Promise<T>) {
    return runner.readOnly((uow) => work(buildContext(uow, actor)));
  },
};

function buildContext(uow: UnitOfWork, actor: Actor): UseCaseContext {
  return { uow, actor, clock, ids, calendar, config };
}
