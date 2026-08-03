import { z } from "zod";
import { verifyPickLocation } from "@/src/application/picking/use-cases/ExecutePickOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ qrValue: z.string().min(1) });

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/picks/[pickId]/allocations/[allocationId]/verify-location">,
) {
  const { pickId, allocationId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const { qrValue } = await readJson(request, schema);
    return verifyPickLocation(useCase, { pickOrderId: pickId, allocationId, qrValue });
  });
}
