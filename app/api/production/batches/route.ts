import { z } from "zod";
import {
  createProductionBatch,
  listProductionBatches,
} from "@/src/application/production/use-cases/ManageProductionBatch";
import { handleMutation, handleQuery } from "@/src/infrastructure/http/handler";
import { readJson, requireIdempotencyKey, searchParam } from "@/src/infrastructure/http/request";

const schema = z.object({
  productSku: z.string().min(1).max(100),
  productName: z.string().min(1).max(200),
  plannedUnits: z.number().int().positive(),
  scheduledAt: z.string().min(1),
  note: z.string().max(500).nullish(),
  bom: z
    .array(z.object({ materialId: z.string().min(1), unitsPerProducedUnit: z.number().positive() }))
    .min(1),
});

export async function GET(request: Request) {
  const status = searchParam(request, "status");
  return handleQuery(request, (ctx) =>
    listProductionBatches(ctx, { status: status ? status.split(",") : undefined }),
  );
}

export async function POST(request: Request) {
  return handleMutation(
    request,
    async (ctx) => {
      const idempotencyKey = requireIdempotencyKey(request);
      const body = await readJson(request, schema);
      return createProductionBatch(ctx, { ...body, scheduledAt: new Date(body.scheduledAt), idempotencyKey });
    },
    { status: 201 },
  );
}
