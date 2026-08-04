import { z } from "zod";
import {
  listRemovalHistory,
  removeStock,
} from "@/src/application/inventory/use-cases/RemoveStock";
import { handleMutation, handleQuery } from "@/src/infrastructure/http/handler";
import { readJson, requireIdempotencyKey, searchParam } from "@/src/infrastructure/http/request";

const schema = z.object({
  lotId: z.string().min(1),
  reason: z.string().min(1).max(500),
  qrValue: z.string().max(200).nullish(),
});

/** Removal history — the audit trail for stock that left the building. */
export async function GET(request: Request) {
  const limit = Number(searchParam(request, "limit"));
  return handleQuery(request, (ctx) =>
    listRemovalHistory(ctx, {
      limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
      search: searchParam(request, "search"),
    }),
  );
}

export async function POST(request: Request) {
  return handleMutation(
    request,
    async (ctx) => {
      const idempotencyKey = requireIdempotencyKey(request);
      return removeStock(ctx, { ...(await readJson(request, schema)), idempotencyKey });
    },
    { status: 201 },
  );
}
