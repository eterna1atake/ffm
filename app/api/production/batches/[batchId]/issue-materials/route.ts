import { issueMaterialsForBatch } from "@/src/application/production/use-cases/ManageProductionBatch";
import { handleMutation } from "@/src/infrastructure/http/handler";

/** Explodes the BOM into pick orders, one per material. */
export async function POST(
  request: Request,
  ctx: RouteContext<"/api/production/batches/[batchId]/issue-materials">,
) {
  const { batchId } = await ctx.params;
  return handleMutation(request, (useCase) => issueMaterialsForBatch(useCase, { batchId }), { status: 201 });
}
