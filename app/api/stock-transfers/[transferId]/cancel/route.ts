import { z } from "zod";
import { cancelTransfer } from "@/src/application/transfer/use-cases/ManageTransfer";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ reason: z.string().max(500).optional() });

export async function POST(request: Request, ctx: RouteContext<"/api/stock-transfers/[transferId]/cancel">) {
  const { transferId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const { reason } = await readJson(request, schema);
    return cancelTransfer(useCase, { transferId, reason });
  });
}
