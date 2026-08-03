import { reconcileExpiredStock } from "@/src/application/inventory/use-cases/ReconcileExpiry";
import { handleCron } from "@/src/infrastructure/http/cron";

/** `Authorization: Bearer $CRON_SECRET`. Flips lapsed lots to EXPIRED. */
export async function POST(request: Request) {
  return handleCron(request, (ctx) => reconcileExpiredStock(ctx));
}
