import { getPickOrder } from "@/src/application/picking/use-cases/GetPickOrders";
import { handleQuery } from "@/src/infrastructure/http/handler";

export async function GET(request: Request, ctx: RouteContext<"/api/picks/[pickId]">) {
  const { pickId } = await ctx.params;
  return handleQuery(request, (useCase) => getPickOrder(useCase, { pickOrderId: pickId }));
}
