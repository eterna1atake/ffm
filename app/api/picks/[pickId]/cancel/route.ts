import { z } from "zod";
import { cancelPickOrder } from "@/src/application/picking/use-cases/ExecutePickOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ reason: z.string().max(500).optional() });

export async function POST(request: Request, ctx: RouteContext<"/api/picks/[pickId]/cancel">) {
  const { pickId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const { reason } = await readJson(request, schema);
    return cancelPickOrder(useCase, { pickOrderId: pickId, reason });
  });
}
