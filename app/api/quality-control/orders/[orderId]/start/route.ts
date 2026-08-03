import { z } from "zod";
import { startInspection } from "@/src/application/quality/use-cases/InspectQualityOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({
  assignedTo: z.string().max(100).optional(),
  confirmedLotNumber: z.string().max(60).optional(),
  version: z.number().int().nonnegative().optional(),
});

export async function POST(request: Request, ctx: RouteContext<"/api/quality-control/orders/[orderId]/start">) {
  const { orderId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    startInspection(useCase, { orderId, ...(await readJson(request, schema)) }),
  );
}
