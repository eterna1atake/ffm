import { confirmTransfer } from "@/src/application/transfer/use-cases/ManageTransfer";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { requireIdempotencyKey } from "@/src/infrastructure/http/request";

export async function POST(request: Request, ctx: RouteContext<"/api/stock-transfers/[transferId]/confirm">) {
  const { transferId } = await ctx.params;
  return handleMutation(request, (useCase) =>
    confirmTransfer(useCase, { transferId, idempotencyKey: requireIdempotencyKey(request) }),
  );
}
