import { getTransfer } from "@/src/application/transfer/use-cases/ManageTransfer";
import { handleQuery } from "@/src/infrastructure/http/handler";

export async function GET(request: Request, ctx: RouteContext<"/api/stock-transfers/[transferId]">) {
  const { transferId } = await ctx.params;
  return handleQuery(request, (useCase) => getTransfer(useCase, { transferId }));
}
