import { defaultMessageFor, type ErrorCode } from "./error-codes";

export type ErrorDetails = Record<string, unknown>;

/**
 * The only error type the application layer is allowed to throw for expected
 * business failures. Anything else reaching the HTTP boundary is a 500.
 */
export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly details: ErrorDetails;

  constructor(code: ErrorCode, message?: string, details: ErrorDetails = {}) {
    super(message ?? defaultMessageFor(code));
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }

  static is(error: unknown): error is DomainError {
    return error instanceof DomainError;
  }

  toJSON() {
    return { code: this.code, message: this.message, details: this.details };
  }
}

export function domainError(code: ErrorCode, message?: string, details?: ErrorDetails): never {
  throw new DomainError(code, message, details);
}
