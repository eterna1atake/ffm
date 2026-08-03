import { z } from "zod";
import { confirmReceipt } from "@/src/application/inbound/use-cases/ConfirmReceipt";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson, requireIdempotencyKey } from "@/src/infrastructure/http/request";

const schema = z.object({ supplierId: z.string().max(100).nullish() });

export async function POST(request: Request, ctx: RouteContext<"/api/inbound/receipts/[receiptId]/confirm">) {
  const { receiptId } = await ctx.params;
  return handleMutation(
    request,
    async (useCase) => {
      const idempotencyKey = requireIdempotencyKey(request);
      const body = await readJson(request, schema);
      return confirmReceipt(useCase, { sessionId: receiptId, idempotencyKey, supplierId: body.supplierId });
    },
    { status: 201 },
  );
}
