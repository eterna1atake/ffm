import { z } from "zod";
import { startZoneCount } from "@/src/application/counting/use-cases/ManageCountPlan";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ qrValue: z.string().min(1) });

export async function POST(request: Request, ctx: RouteContext<"/api/cycle-count/plans/[planId]/start-zone">) {
  const { planId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    startZoneCount(useCase, { planId, ...(await readJson(request, schema)) }),
  );
}
