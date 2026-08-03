import { z } from "zod";
import { listReceipts } from "@/src/application/inbound/use-cases/GetReceiving";
import { startReceivingSession } from "@/src/application/inbound/use-cases/StartReceivingSession";
import { handleMutation, handleQuery } from "@/src/infrastructure/http/handler";
import { readJson, searchParam } from "@/src/infrastructure/http/request";

const createSchema = z.object({ qrValue: z.string().min(1) });

export async function GET(request: Request) {
  const limit = Number(searchParam(request, "limit") ?? 100);
  return handleQuery(request, (ctx) => listReceipts(ctx, { limit: Number.isFinite(limit) ? limit : 100 }));
}

/** Opens a receiving session for the scanned location. */
export async function POST(request: Request) {
  return handleMutation(
    request,
    async (ctx) => startReceivingSession(ctx, await readJson(request, createSchema)),
    { status: 201 },
  );
}
