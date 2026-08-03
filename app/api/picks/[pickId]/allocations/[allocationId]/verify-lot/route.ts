import { z } from "zod";
import { verifyPickLot } from "@/src/application/picking/use-cases/ExecutePickOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ lotNumber: z.string().min(1).max(60) });

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/picks/[pickId]/allocations/[allocationId]/verify-lot">,
) {
  const { pickId, allocationId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const { lotNumber } = await readJson(request, schema);
    return verifyPickLot(useCase, { pickOrderId: pickId, allocationId, lotNumber });
  });
}
