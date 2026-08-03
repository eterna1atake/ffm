import { validateReceivingSession } from "@/src/application/inbound/use-cases/ValidateReceivingSession";
import { handleMutation } from "@/src/infrastructure/http/handler";

/** Full pre-commit validation; advances the session to REVIEW. */
export async function POST(request: Request, ctx: RouteContext<"/api/inbound/receipts/[receiptId]/validate">) {
  const { receiptId } = await ctx.params;
  return handleMutation(request, (useCase) => validateReceivingSession(useCase, { sessionId: receiptId }));
}
