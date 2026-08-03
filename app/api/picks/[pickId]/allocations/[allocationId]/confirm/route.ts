import { z } from "zod";
import { confirmPickAllocation } from "@/src/application/picking/use-cases/ExecutePickOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson, requireIdempotencyKey } from "@/src/infrastructure/http/request";

const schema = z.object({
  actualUnits: z.number().int().positive(),
  shortPickReason: z.string().max(500).nullish(),
});

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/picks/[pickId]/allocations/[allocationId]/confirm">,
) {
  const { pickId, allocationId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const idempotencyKey = requireIdempotencyKey(request);
    const body = await readJson(request, schema);
    return confirmPickAllocation(useCase, { pickOrderId: pickId, allocationId, idempotencyKey, ...body });
  });
}
