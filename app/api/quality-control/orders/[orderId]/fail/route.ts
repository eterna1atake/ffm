import { z } from "zod";
import { failQualityOrder } from "@/src/application/quality/use-cases/FinalizeQualityOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";
import { resultSchema } from "../results/route";

const schema = z.object({
  failureCategory: z.string().min(1).max(100),
  failureReason: z.string().min(1).max(2000),
  resultNote: z.string().max(2000).optional(),
  results: z.array(resultSchema).optional(),
  version: z.number().int().nonnegative().optional(),
});

export async function POST(request: Request, ctx: RouteContext<"/api/quality-control/orders/[orderId]/fail">) {
  const { orderId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    failQualityOrder(useCase, { orderId, ...(await readJson(request, schema)) }),
  );
}
