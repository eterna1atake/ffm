import { timingSafeEqual } from "node:crypto";
import type { UseCaseContext } from "../../application/shared/UseCaseContext";
import { DomainError } from "../../domain/shared/errors/DomainError";
import type { Actor } from "../../domain/shared/value-objects/Actor";
import { container } from "../di/container";
import { mapErrorToResponse } from "./error-mapper";

/** Cron work is attributed to a fixed system actor with ADMIN rights. */
const SYSTEM_ACTOR: Actor = { id: "system-cron", displayName: "Scheduled Job", role: "ADMIN" };

function assertCronSecret(request: Request) {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) {
    throw new DomainError("INTERNAL_ERROR", "CRON_SECRET is not configured.");
  }
  const header = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() ?? "";
  const a = Buffer.from(header);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new DomainError("AUTHENTICATION_REQUIRED", "Invalid cron credentials.");
  }
}

/**
 * Cron endpoints are unauthenticated by session but gated by a shared secret and
 * run as the system actor. Same transaction guarantees as any other mutation.
 */
export async function handleCron<T>(request: Request, work: (ctx: UseCaseContext) => Promise<T>) {
  try {
    assertCronSecret(request);
    const result = await container.transaction(SYSTEM_ACTOR, work, { timeout: 60_000 });
    return Response.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return mapErrorToResponse(error);
  }
}
