import { randomUUID } from "node:crypto";
import type { IClock, IIdGenerator } from "../../application/shared/ports/IClock";

export class SystemClock implements IClock {
  now() {
    return new Date();
  }
}

/** Deterministic stand-in for tests. */
export class FixedClock implements IClock {
  constructor(private readonly fixed: Date) {}
  now() {
    return new Date(this.fixed);
  }
}

export class UuidIdGenerator implements IIdGenerator {
  next() {
    return randomUUID();
  }

  /**
   * `PREFIX-YYYYMMDD-XXXXXX`. The random tail avoids a per-day counter table and
   * the lock contention that comes with it; uniqueness is still guaranteed by the
   * unique index on the number column.
   */
  documentNumber(prefix: string, now: Date) {
    const day = now.toISOString().slice(0, 10).replaceAll("-", "");
    const tail = randomUUID().replaceAll("-", "").slice(0, 6).toUpperCase();
    return `${prefix}-${day}-${tail}`;
  }
}
