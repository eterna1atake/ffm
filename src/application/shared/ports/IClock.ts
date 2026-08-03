/** Injected so every use case and test can control "now". */
export interface IClock {
  now(): Date;
}

export interface IIdGenerator {
  /** Opaque unique id (cuid/uuid). */
  next(): string;
  /** Human-facing document number, e.g. `RCV-20260803-4F2A19`. */
  documentNumber(prefix: string, now: Date): string;
}
