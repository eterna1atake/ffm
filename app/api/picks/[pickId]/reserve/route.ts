import { reservePickOrder } from "@/src/application/picking/use-cases/ExecutePickOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";

export async function POST(request: Request, ctx: RouteContext<"/api/picks/[pickId]/reserve">) {
  const { pickId } = await ctx.params;
  return handleMutation(request, (useCase) => reservePickOrder(useCase, { pickOrderId: pickId }));
}
