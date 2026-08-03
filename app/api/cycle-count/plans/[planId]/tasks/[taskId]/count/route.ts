import { z } from "zod";
import { recordZoneCount } from "@/src/application/counting/use-cases/ManageCountPlan";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({
  counts: z
    .array(
      z.object({
        lotId: z.string().min(1),
        countedUnits: z.number().int().nonnegative(),
        note: z.string().max(500).nullish(),
      }),
    )
    .min(1),
});

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/cycle-count/plans/[planId]/tasks/[taskId]/count">,
) {
  const { planId, taskId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    recordZoneCount(useCase, { planId, taskId, ...(await readJson(request, schema)) }),
  );
}
