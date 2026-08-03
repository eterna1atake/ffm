import { approveCountVariance } from "@/src/application/counting/use-cases/ManageCountPlan";
import { handleMutation } from "@/src/infrastructure/http/handler";

/** SUPERVISOR only — variances above the plan threshold need a signature. */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/cycle-count/plans/[planId]/tasks/[taskId]/lines/[lineId]/approve">,
) {
  const { planId, taskId, lineId } = await ctx.params;
  return handleMutation(request, (useCase) => approveCountVariance(useCase, { planId, taskId, lineId }));
}
