import { releaseExpiredReservations } from "@/src/application/inventory/use-cases/ReconcileExpiry";
import { handleCron } from "@/src/infrastructure/http/cron";

/** Frees stock and capacity held by abandoned sessions and stale transfers. */
export async function POST(request: Request) {
  return handleCron(request, (ctx) => releaseExpiredReservations(ctx));
}
