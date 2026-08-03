import { z } from "zod";
import { cancelCountPlan } from "@/src/application/counting/use-cases/ManageCountPlan";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ reason: z.string().max(500).optional() });

export async function POST(request: Request, ctx: RouteContext<"/api/cycle-count/plans/[planId]/cancel">) {
  const { planId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const { reason } = await readJson(request, schema);
    return cancelCountPlan(useCase, { planId, reason });
  });
}
