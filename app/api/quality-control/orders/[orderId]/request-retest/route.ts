import { z } from "zod";
import { requestQualityRetest } from "@/src/application/quality/use-cases/FinalizeQualityOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({
  reason: z.string().min(1).max(2000),
  dueAt: z.string().min(1),
  assignedTo: z.string().max(100).optional(),
  version: z.number().int().nonnegative().optional(),
});

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/quality-control/orders/[orderId]/request-retest">,
) {
  const { orderId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const body = await readJson(request, schema);
    return requestQualityRetest(useCase, { orderId, ...body, dueAt: new Date(body.dueAt) });
  });
}
