import { startPickExecution } from "@/src/application/picking/use-cases/ExecutePickOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";

export async function POST(request: Request, ctx: RouteContext<"/api/picks/[pickId]/start">) {
  const { pickId } = await ctx.params;
  return handleMutation(request, (useCase) => startPickExecution(useCase, { pickOrderId: pickId }));
}
