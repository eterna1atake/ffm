import { getCountPlan } from "@/src/application/counting/use-cases/ManageCountPlan";
import { handleQuery } from "@/src/infrastructure/http/handler";

export async function GET(request: Request, ctx: RouteContext<"/api/cycle-count/plans/[planId]">) {
  const { planId } = await ctx.params;
  return handleQuery(request, (useCase) => getCountPlan(useCase, { planId }));
}
