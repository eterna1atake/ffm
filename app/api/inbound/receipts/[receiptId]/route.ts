import { z } from "zod";
import { getReceiving } from "@/src/application/inbound/use-cases/GetReceiving";
import { updateReceivingDetails } from "@/src/application/inbound/use-cases/UpdateReceivingDetails";
import { handleMutation, handleQuery } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const patchSchema = z.object({
  supplierName: z.string().max(150).nullish(),
  supplierLotNumber: z.string().max(60).nullish(),
  expiryAt: z.string().nullish(),
  quantityUnits: z.number().int().positive().nullish(),
  note: z.string().max(500).nullish(),
  version: z.number().int().nonnegative().optional(),
});

export async function GET(request: Request, ctx: RouteContext<"/api/inbound/receipts/[receiptId]">) {
  const { receiptId } = await ctx.params;
  return handleQuery(request, (useCase) => getReceiving(useCase, { id: receiptId }));
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/inbound/receipts/[receiptId]">) {
  const { receiptId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    updateReceivingDetails(useCase, { sessionId: receiptId, ...(await readJson(request, patchSchema)) }),
  );
}
