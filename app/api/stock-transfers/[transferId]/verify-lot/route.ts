import { z } from "zod";
import { verifyTransferLot } from "@/src/application/transfer/use-cases/ManageTransfer";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ lotNumber: z.string().min(1).max(60) });

export async function POST(request: Request, ctx: RouteContext<"/api/stock-transfers/[transferId]/verify-lot">) {
  const { transferId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    verifyTransferLot(useCase, { transferId, ...(await readJson(request, schema)) }),
  );
}
