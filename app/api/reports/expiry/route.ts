import { getExpiryDashboard } from "@/src/application/inventory/use-cases/ReconcileExpiry";
import { handleQuery } from "@/src/infrastructure/http/handler";

export async function GET(request: Request) {
  return handleQuery(request, (ctx) => getExpiryDashboard(ctx));
}
