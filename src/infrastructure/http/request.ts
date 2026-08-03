import type { z } from "zod";
import { DomainError } from "../../domain/shared/errors/DomainError";

/** Parses and validates a JSON body. An empty body is treated as `{}`. */
export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    const text = await request.text();
    raw = text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new DomainError("VALIDATION_FAILED", "Request body is not valid JSON.");
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new DomainError("VALIDATION_FAILED", "The request payload is invalid.", {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    });
  }
  return parsed.data;
}

export function requireIdempotencyKey(request: Request) {
  const key = request.headers.get("Idempotency-Key")?.trim();
  if (!key) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");
  if (key.length > 200) {
    throw new DomainError("VALIDATION_FAILED", "Idempotency-Key must be 200 characters or fewer.");
  }
  return key;
}

export function searchParam(request: Request, name: string) {
  return new URL(request.url).searchParams.get(name)?.trim() || undefined;
}
