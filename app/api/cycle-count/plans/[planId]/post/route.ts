import { postCountPlan } from "@/src/application/counting/use-cases/ManageCountPlan";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { requireIdempotencyKey } from "@/src/infrastructure/http/request";

/** Writes the ADJUSTMENT ledger rows and unblocks the counted zones. */
export async function POST(request: Request, ctx: RouteContext<"/api/cycle-count/plans/[planId]/post">) {
  const { planId } = await ctx.params;
  return handleMutation(request, (useCase) =>
    postCountPlan(useCase, { planId, idempotencyKey: requireIdempotencyKey(request) }),
  );
}
