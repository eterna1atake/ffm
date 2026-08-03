import type { IAuditLogger } from "./IAuditLogger";
import type { IIdempotencyStore } from "./IIdempotencyStore";
import type { ICountRepository } from "../../counting/ports/ICountRepository";
import type { IInboundRepository } from "../../inbound/ports/IInboundRepository";
import type { IInventoryLedger } from "../../inventory/ports/IInventoryLedger";
import type { ILocationDirectory } from "../../inventory/ports/ILocationDirectory";
import type { IMaterialCatalog } from "../../inventory/ports/IMaterialCatalog";
import type { IScanJournal } from "../../inventory/ports/IScanJournal";
import type { IStockReader } from "../../inventory/ports/IStockReader";
import type { IStockWriter } from "../../inventory/ports/IStockWriter";
import type { IPickRepository } from "../../picking/ports/IPickRepository";
import type { IProductionRepository } from "../../production/ports/IProductionRepository";
import type { IQualityRepository } from "../../quality/ports/IQualityRepository";
import type { ITransferRepository } from "../../transfer/ports/ITransferRepository";

/**
 * Handles available inside one transaction. Use cases receive this — never a
 * Prisma client — so the application layer stays persistence agnostic.
 */
export type UnitOfWork = {
  readonly locations: ILocationDirectory;
  readonly materials: IMaterialCatalog;
  readonly stockReader: IStockReader;
  readonly stockWriter: IStockWriter;
  readonly ledger: IInventoryLedger;
  readonly inbound: IInboundRepository;
  readonly quality: IQualityRepository;
  readonly picking: IPickRepository;
  readonly transfers: ITransferRepository;
  readonly production: IProductionRepository;
  readonly counting: ICountRepository;
  readonly idempotency: IIdempotencyStore;
  readonly audit: IAuditLogger;
  /** Writes outside the transaction — failed scans must survive a rollback. */
  readonly scanJournal: IScanJournal;
};

export type TransactionOptions = {
  /** Wait for a free connection, ms. */
  maxWait?: number;
  /** Abort the transaction after this many ms. */
  timeout?: number;
  /** Serializable only where a uniqueness race cannot be expressed as an index. */
  isolation?: "ReadCommitted" | "Serializable";
};

export interface IUnitOfWorkRunner {
  run<T>(work: (uow: UnitOfWork) => Promise<T>, options?: TransactionOptions): Promise<T>;
}
