import { z } from "zod";
import { reopenQualityOrder } from "@/src/application/quality/use-cases/FinalizeQualityOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ reason: z.string().min(1).max(2000) });

/** SUPERVISOR only — see reopenQualityOrder. */
export async function POST(request: Request, ctx: RouteContext<"/api/quality-control/orders/[orderId]/reopen">) {
  const { orderId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    reopenQualityOrder(useCase, { orderId, ...(await readJson(request, schema)) }),
  );
}
