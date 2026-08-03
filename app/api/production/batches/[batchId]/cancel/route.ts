import { z } from "zod";
import { cancelProductionBatch } from "@/src/application/production/use-cases/ManageProductionBatch";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ reason: z.string().max(500).optional() });

export async function POST(request: Request, ctx: RouteContext<"/api/production/batches/[batchId]/cancel">) {
  const { batchId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const { reason } = await readJson(request, schema);
    return cancelProductionBatch(useCase, { batchId, reason });
  });
}
