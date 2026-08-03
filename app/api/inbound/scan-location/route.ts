import { z } from "zod";
import { scanReceivingLocation } from "@/src/application/inbound/use-cases/ScanReceivingLocation";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const schema = z.object({ qrValue: z.string().min(1) });

/** Mutating because every scan attempt is journalled. */
export async function POST(request: Request) {
  return handleMutation(request, async (ctx) => scanReceivingLocation(ctx, await readJson(request, schema)));
}
