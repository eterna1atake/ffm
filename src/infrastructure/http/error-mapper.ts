import { Prisma } from "@prisma/client";
import { DomainError } from "../../domain/shared/errors/DomainError";
import { ERROR_CATALOG, httpStatusFor, type ErrorCode } from "../../domain/shared/errors/error-codes";

export type ErrorBody = {
  error: { code: ErrorCode; message: string; details: Record<string, unknown> };
};

function body(code: ErrorCode, message: string, details: Record<string, unknown> = {}): ErrorBody {
  return { error: { code, message, details } };
}

/**
 * The single translation point from thrown errors to HTTP.
 * Anything that is not a DomainError is a bug or an infrastructure failure and is
 * logged, then reported as 500 without leaking internals to the client.
 */
export function mapErrorToResponse(error: unknown): Response {
  if (DomainError.is(error)) {
    return Response.json(body(error.code, error.message, error.details), { status: httpStatusFor(error.code) });
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // Always logged: a database-level failure reaching this point is a defect,
    // even when it maps to a tidy 4xx for the client.
    console.error(`[ffm] prisma error ${error.code}`, error.message, error.meta);
    if (error.code === "P2002") {
      return Response.json(body("IDEMPOTENCY_CONFLICT", ERROR_CATALOG.IDEMPOTENCY_CONFLICT.message), { status: 409 });
    }
    if (error.code === "P2025") {
      return Response.json(body("LOT_NOT_FOUND", "The requested record no longer exists."), { status: 404 });
    }
    if (error.code === "P2034") {
      return Response.json(
        body("OPTIMISTIC_LOCK_FAILURE", "The operation was rolled back due to a write conflict. Please retry."),
        { status: 409 },
      );
    }
  }

  console.error("[ffm] unhandled error", error);
  return Response.json(body("INTERNAL_ERROR", ERROR_CATALOG.INTERNAL_ERROR.message), { status: 500 });
}
