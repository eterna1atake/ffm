import { validateQualityOrder } from "@/src/application/quality/use-cases/InspectQualityOrder";
import { handleQuery } from "@/src/infrastructure/http/handler";

/** Pre-flight for the Pass button: lists every blocker without writing anything. */
export async function GET(request: Request, ctx: RouteContext<"/api/quality-control/orders/[orderId]/validate">) {
  const { orderId } = await ctx.params;
  return handleQuery(request, (useCase) => validateQualityOrder(useCase, { orderId }));
}

export async function POST(request: Request, ctx: RouteContext<"/api/quality-control/orders/[orderId]/validate">) {
  const { orderId } = await ctx.params;
  return handleQuery(request, (useCase) => validateQualityOrder(useCase, { orderId }));
}
