import { z } from "zod";
import { scanQualityLocation } from "@/src/application/quality/use-cases/GetQualityOrders";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ qrValue: z.string().min(1) });

export async function POST(request: Request) {
  return handleMutation(request, async (ctx) => scanQualityLocation(ctx, await readJson(request, schema)));
}
