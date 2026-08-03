import { z } from "zod";
import { resolveLocationQr } from "@/src/application/inventory/use-cases/ResolveLocationQr";
import { handleQuery } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ qrValue: z.string().min(1) });

export async function POST(request: Request) {
  return handleQuery(request, async (ctx) => resolveLocationQr(ctx, await readJson(request, schema)));
}
