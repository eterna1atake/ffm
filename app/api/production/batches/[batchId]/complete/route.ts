import { completeProductionBatch } from "@/src/application/production/use-cases/ManageProductionBatch";
import { handleMutation } from "@/src/infrastructure/http/handler";

export async function POST(request: Request, ctx: RouteContext<"/api/production/batches/[batchId]/complete">) {
  const { batchId } = await ctx.params;
  return handleMutation(request, (useCase) => completeProductionBatch(useCase, { batchId }));
}
