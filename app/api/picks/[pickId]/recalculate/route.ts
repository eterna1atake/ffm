import { recalculatePickPlan } from "@/src/application/picking/use-cases/PlanPickOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";

/** Re-runs FEFO for the outstanding remainder and drops stale reservations. */
export async function POST(request: Request, ctx: RouteContext<"/api/picks/[pickId]/recalculate">) {
  const { pickId } = await ctx.params;
  return handleMutation(request, (useCase) => recalculatePickPlan(useCase, { pickOrderId: pickId }));
}
