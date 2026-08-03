import { markReturnReady } from "@/src/application/quality/use-cases/ManageReturn";
import { handleMutation } from "@/src/infrastructure/http/handler";

export async function POST(
  request: Request,
  ctx: RouteContext<"/api/quality-control/returns/[returnId]/mark-ready">,
) {
  const { returnId } = await ctx.params;
  return handleMutation(request, (useCase) => markReturnReady(useCase, { returnId }));
}
