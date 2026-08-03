import { getActiveReceivingSession } from "@/src/application/inbound/use-cases/GetReceiving";
import { handleQuery } from "@/src/infrastructure/http/handler";

/** Backs the "unfinished receipt" navigation guard. */
export async function GET(request: Request) {
  return handleQuery(request, (ctx) => getActiveReceivingSession(ctx));
}
