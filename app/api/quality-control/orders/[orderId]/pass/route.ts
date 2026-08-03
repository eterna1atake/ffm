import { z } from "zod";
import { passQualityOrder } from "@/src/application/quality/use-cases/FinalizeQualityOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";
import { resultSchema } from "../results/route";

const schema = z.object({
  results: z.array(resultSchema).optional(),
  version: z.number().int().nonnegative().optional(),
});

export async function POST(request: Request, ctx: RouteContext<"/api/quality-control/orders/[orderId]/pass">) {
  const { orderId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    passQualityOrder(useCase, { orderId, ...(await readJson(request, schema)) }),
  );
}
