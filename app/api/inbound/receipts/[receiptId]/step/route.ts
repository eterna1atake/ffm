import { z } from "zod";
import { setReceivingStep } from "@/src/application/inbound/use-cases/ValidateReceivingSession";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ step: z.enum(["ENTER_DETAILS", "REVIEW"]) });

export async function POST(request: Request, ctx: RouteContext<"/api/inbound/receipts/[receiptId]/step">) {
  const { receiptId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const { step } = await readJson(request, schema);
    return setReceivingStep(useCase, { sessionId: receiptId, step });
  });
}
