import { getBatchTraceability } from "@/src/application/production/use-cases/ManageProductionBatch";
import { handleQuery } from "@/src/infrastructure/http/handler";

/** lot → pick → batch chain for one batch. */
export async function GET(request: Request, ctx: RouteContext<"/api/production/batches/[batchId]/traceability">) {
  const { batchId } = await ctx.params;
  return handleQuery(request, (useCase) => getBatchTraceability(useCase, { batchId }));
}
