import { z } from "zod";
import { scanTransferDestination } from "@/src/application/transfer/use-cases/ManageTransfer";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ qrValue: z.string().min(1) });

export async function POST(request: Request, ctx: RouteContext<"/api/stock-transfers/[transferId]/scan-destination">) {
  const { transferId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    scanTransferDestination(useCase, { transferId, ...(await readJson(request, schema)) }),
  );
}
