import { getProductionBatch } from "@/src/application/production/use-cases/ManageProductionBatch";
import { handleQuery } from "@/src/infrastructure/http/handler";

export async function GET(request: Request, ctx: RouteContext<"/api/production/batches/[batchId]">) {
  const { batchId } = await ctx.params;
  return handleQuery(request, (useCase) => getProductionBatch(useCase, { batchId }));
}
