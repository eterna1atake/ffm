import { getQualityOrderDetail } from "@/src/application/quality/use-cases/GetQualityOrders";
import { handleQuery } from "@/src/infrastructure/http/handler";

export async function GET(request: Request, ctx: RouteContext<"/api/quality-control/orders/[orderId]">) {
  const { orderId } = await ctx.params;
  return handleQuery(request, (useCase) => getQualityOrderDetail(useCase, { orderId }));
}
