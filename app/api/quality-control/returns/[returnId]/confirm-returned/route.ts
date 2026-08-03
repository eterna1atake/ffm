import { confirmReturned } from "@/src/application/quality/use-cases/ManageReturn";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { requireIdempotencyKey } from "@/src/infrastructure/http/request";

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/quality-control/returns/[returnId]/confirm-returned">,
) {
  const { returnId } = await ctx.params;
  return handleMutation(request, (useCase) =>
    confirmReturned(useCase, { returnId, idempotencyKey: requireIdempotencyKey(request) }),
  );
}
