import { z } from "zod";
import { createTransfer, listTransfers } from "@/src/application/transfer/use-cases/ManageTransfer";
import { handleMutation, handleQuery } from "@/src/infrastructure/http/handler";
import { readJson, requireIdempotencyKey, searchParam } from "@/src/infrastructure/http/request";

const schema = z.object({
  materialId: z.string().min(1),
  quantityUnits: z.number().int().positive(),
  reasonCode: z.string().max(100).nullish(),
  note: z.string().max(500).nullish(),
});

export async function GET(request: Request) {
  const status = searchParam(request, "status");
  return handleQuery(request, (ctx) => listTransfers(ctx, { status: status ? status.split(",") : undefined }));
}

export async function POST(request: Request) {
  return handleMutation(
    request,
    async (ctx) => createTransfer(ctx, { ...(await readJson(request, schema)), idempotencyKey: requireIdempotencyKey(request) }),
    { status: 201 },
  );
}
