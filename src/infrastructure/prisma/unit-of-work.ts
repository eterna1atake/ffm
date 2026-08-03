import { Prisma, type PrismaClient } from "@prisma/client";
import type {
  IUnitOfWorkRunner,
  TransactionOptions,
  UnitOfWork,
} from "../../application/shared/ports/IUnitOfWork";
import { PrismaAuditLogger } from "./repositories/PrismaAuditLogger";
import { PrismaCountRepository } from "./repositories/PrismaCountRepository";
import { PrismaIdempotencyStore } from "./repositories/PrismaIdempotencyStore";
import { PrismaInboundRepository } from "./repositories/PrismaInboundRepository";
import { PrismaInventoryLedger } from "./repositories/PrismaInventoryLedger";
import { PrismaLocationDirectory } from "./repositories/PrismaLocationDirectory";
import { PrismaMaterialCatalog } from "./repositories/PrismaMaterialCatalog";
import { PrismaPickRepository } from "./repositories/PrismaPickRepository";
import { PrismaProductionRepository } from "./repositories/PrismaProductionRepository";
import { PrismaQualityRepository } from "./repositories/PrismaQualityRepository";
import { PrismaScanJournal } from "./repositories/PrismaScanJournal";
import { PrismaTransferRepository } from "./repositories/PrismaTransferRepository";
import { PrismaStockReader } from "./repositories/PrismaStockReader";
import { PrismaStockWriter } from "./repositories/PrismaStockWriter";

const DEFAULT_OPTIONS: Required<Pick<TransactionOptions, "maxWait" | "timeout">> = {
  maxWait: 5_000,
  timeout: 15_000,
};

/**
 * Builds one repository set per transaction. Repositories are cheap wrappers over
 * the transaction client, so constructing them per call keeps them from leaking
 * across transaction boundaries.
 */
export class PrismaUnitOfWorkRunner implements IUnitOfWorkRunner {
  private readonly scanJournal: PrismaScanJournal;

  constructor(
    private readonly client: PrismaClient,
    private readonly idempotencyTtlHours: number,
  ) {
    // Intentionally bound to the root client: journal writes must outlive rollbacks.
    this.scanJournal = new PrismaScanJournal(client);
  }

  run<T>(work: (uow: UnitOfWork) => Promise<T>, options?: TransactionOptions): Promise<T> {
    return this.client.$transaction(
      (tx) => work(this.build(tx)),
      {
        maxWait: options?.maxWait ?? DEFAULT_OPTIONS.maxWait,
        timeout: options?.timeout ?? DEFAULT_OPTIONS.timeout,
        isolationLevel:
          options?.isolation === "Serializable"
            ? Prisma.TransactionIsolationLevel.Serializable
            : Prisma.TransactionIsolationLevel.ReadCommitted,
      },
    );
  }

  /** Read-only path: no transaction, so queries do not hold a connection open. */
  readOnly<T>(work: (uow: UnitOfWork) => Promise<T>): Promise<T> {
    return work(this.build(this.client));
  }

  private build(tx: Prisma.TransactionClient): UnitOfWork {
    return {
      locations: new PrismaLocationDirectory(tx),
      materials: new PrismaMaterialCatalog(tx),
      stockReader: new PrismaStockReader(tx),
      stockWriter: new PrismaStockWriter(tx),
      ledger: new PrismaInventoryLedger(tx),
      inbound: new PrismaInboundRepository(tx),
      quality: new PrismaQualityRepository(tx),
      picking: new PrismaPickRepository(tx),
      transfers: new PrismaTransferRepository(tx),
      production: new PrismaProductionRepository(tx),
      counting: new PrismaCountRepository(tx),
      idempotency: new PrismaIdempotencyStore(tx, this.idempotencyTtlHours),
      audit: new PrismaAuditLogger(tx),
      scanJournal: this.scanJournal,
    };
  }
}
