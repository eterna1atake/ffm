import { z } from "zod";
import { scanTransferSource } from "@/src/application/transfer/use-cases/ManageTransfer";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ qrValue: z.string().min(1) });

export async function POST(request: Request, ctx: RouteContext<"/api/stock-transfers/[transferId]/scan-source">) {
  const { transferId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    scanTransferSource(useCase, { transferId, ...(await readJson(request, schema)) }),
  );
}
