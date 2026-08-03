import { z } from "zod";
import { cancelReceivingSession } from "@/src/application/inbound/use-cases/CancelReceivingSession";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ reason: z.string().max(500).optional() });

export async function POST(request: Request, ctx: RouteContext<"/api/inbound/receipts/[receiptId]/cancel">) {
  const { receiptId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const { reason } = await readJson(request, schema);
    return cancelReceivingSession(useCase, { sessionId: receiptId, reason });
  });
}
