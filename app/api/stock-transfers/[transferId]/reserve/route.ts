import { reserveTransfer } from "@/src/application/transfer/use-cases/ManageTransfer";
import { handleMutation } from "@/src/infrastructure/http/handler";

export async function POST(request: Request, ctx: RouteContext<"/api/stock-transfers/[transferId]/reserve">) {
  const { transferId } = await ctx.params;
  return handleMutation(request, (useCase) => reserveTransfer(useCase, { transferId }));
}
