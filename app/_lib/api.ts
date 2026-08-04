export type ApiError = {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  status: number;
};

export class ApiRequestError extends Error {
  constructor(readonly error: ApiError) {
    super(error.message);
    this.name = "ApiRequestError";
  }
}

/** Every mutation that creates an entity needs one; the server rejects reuse with a different body. */
export function newIdempotencyKey() {
  return crypto.randomUUID();
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  /** Dev-only actor override; ignored once AUTH_DISABLED is off. */
  actor?: { id: string; role: string };
};

/**
 * Thin fetch wrapper. Turns the server's `{ error: { code, message } }` envelope
 * into a typed exception so screens can react to the code, not to a string.
 */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
  if (options.actor) {
    headers["x-ffm-actor-id"] = options.actor.id;
    headers["x-ffm-actor-role"] = options.actor.role;
  }

  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    cache: "no-store",
  });

  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const error = payload?.error ?? {};
    throw new ApiRequestError({
      code: error.code ?? "INTERNAL_ERROR",
      message: error.message ?? `Request failed with status ${response.status}.`,
      details: error.details,
      status: response.status,
    });
  }
  return payload as T;
}

export function errorOf(error: unknown): ApiError {
  if (error instanceof ApiRequestError) return error.error;
  if (error && typeof error === "object" && "code" in error && "message" in error) {
    const candidate = error as ApiError;
    if (typeof candidate.code === "string" && typeof candidate.message === "string") {
      return {
        code: candidate.code,
        message: candidate.message,
        details: candidate.details,
        status: candidate.status ?? 500,
      };
    }
  }
  return {
    code: "INTERNAL_ERROR",
    message: error instanceof Error ? error.message : "Unexpected error.",
    status: 500,
  };
}
