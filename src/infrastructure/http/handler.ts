import type { UseCaseContext } from "../../application/shared/UseCaseContext";
import type { TransactionOptions } from "../../application/shared/ports/IUnitOfWork";
import { getActor } from "../auth/actor";
import { container } from "../di/container";
import { mapErrorToResponse } from "./error-mapper";

type HandlerOptions = { status?: number; transaction?: TransactionOptions };

/**
 * Removes the try/catch + auth + transaction boilerplate from every route file,
 * so a route handler is genuinely just "parse request → call use case".
 */
export async function handleMutation<T>(
  request: Request,
  work: (ctx: UseCaseContext) => Promise<T>,
  options?: HandlerOptions,
): Promise<Response> {
  try {
    const actor = await getActor(request);
    const result = await container.transaction(actor, work, options?.transaction);
    return Response.json(result, { status: options?.status ?? 200 });
  } catch (error) {
    return mapErrorToResponse(error);
  }
}

export async function handleQuery<T>(
  request: Request,
  work: (ctx: UseCaseContext) => Promise<T>,
): Promise<Response> {
  try {
    const actor = await getActor(request);
    const result = await container.query(actor, work);
    return Response.json(result, {
      status: 200,
      // Warehouse state changes constantly; a cached balance is a wrong balance.
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return mapErrorToResponse(error);
  }
}
