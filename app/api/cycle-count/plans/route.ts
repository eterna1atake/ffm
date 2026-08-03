import { z } from "zod";
import { createCountPlan, listCountPlans } from "@/src/application/counting/use-cases/ManageCountPlan";
import { handleMutation, handleQuery } from "@/src/infrastructure/http/handler";
import { readJson, requireIdempotencyKey, searchParam } from "@/src/infrastructure/http/request";

const schema = z.object({
  name: z.string().min(1).max(200),
  zoneIds: z.array(z.string().min(1)).min(1),
  scheduledAt: z.string().min(1),
  varianceThresholdUnits: z.number().int().nonnegative().optional(),
});

export async function GET(request: Request) {
  const status = searchParam(request, "status");
  return handleQuery(request, (ctx) => listCountPlans(ctx, { status: status ? status.split(",") : undefined }));
}

export async function POST(request: Request) {
  return handleMutation(
    request,
    async (ctx) => {
      const idempotencyKey = requireIdempotencyKey(request);
      const body = await readJson(request, schema);
      return createCountPlan(ctx, { ...body, scheduledAt: new Date(body.scheduledAt), idempotencyKey });
    },
    { status: 201 },
  );
}
