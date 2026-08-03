import { getContainerInventory } from "@/src/application/inventory/use-cases/GetInventoryOverview";
import { handleQuery } from "@/src/infrastructure/http/handler";

export async function GET(request: Request, ctx: RouteContext<"/api/containers/[containerId]/inventory">) {
  const { containerId } = await ctx.params;
  return handleQuery(request, (useCase) => getContainerInventory(useCase, { containerId }));
}
