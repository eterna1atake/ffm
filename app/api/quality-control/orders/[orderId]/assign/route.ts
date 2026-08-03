import { z } from "zod";
import { assignQualityOrder } from "@/src/application/quality/use-cases/InspectQualityOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({
  assignedTo: z.string().min(1).max(100),
  version: z.number().int().nonnegative().optional(),
});

export async function POST(request: Request, ctx: RouteContext<"/api/quality-control/orders/[orderId]/assign">) {
  const { orderId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    assignQualityOrder(useCase, { orderId, ...(await readJson(request, schema)) }),
  );
}
