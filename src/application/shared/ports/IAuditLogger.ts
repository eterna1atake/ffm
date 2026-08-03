import type { Actor } from "../../../domain/shared/value-objects/Actor";

export type AuditEntry = {
  action: string;
  entity: string;
  entityId: string;
  actor: Actor;
  details?: Record<string, unknown>;
};

/** Append-only trail of who changed what. Written inside the same transaction. */
export interface IAuditLogger {
  record(entry: AuditEntry): Promise<void>;
}
