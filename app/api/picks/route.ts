import { z } from "zod";
import { listPickOrders } from "@/src/application/picking/use-cases/GetPickOrders";
import { createPickOrder } from "@/src/application/picking/use-cases/PlanPickOrder";
import { handleMutation, handleQuery } from "@/src/infrastructure/http/handler";
import { readJson, requireIdempotencyKey, searchParam } from "@/src/infrastructure/http/request";

const schema = z.object({
  materialId: z.string().min(1),
  requestedUnits: z.number().int().positive(),
  note: z.string().max(500).nullish(),
});

export async function GET(request: Request) {
  const scope = searchParam(request, "scope")?.toUpperCase();
  return handleQuery(request, (ctx) =>
    listPickOrders(ctx, {
      scope: scope === "OPEN" || scope === "HISTORY" ? scope : "ALL",
      materialId: searchParam(request, "materialId"),
    }),
  );
}

export async function POST(request: Request) {
  return handleMutation(
    request,
    async (ctx) => {
      const idempotencyKey = requireIdempotencyKey(request);
      return createPickOrder(ctx, { ...(await readJson(request, schema)), idempotencyKey });
    },
    { status: 201 },
  );
}
