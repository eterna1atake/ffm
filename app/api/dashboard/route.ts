import { getWarehouseDashboard } from "@/src/application/inventory/use-cases/GetWarehouseDashboard";
import { handleQuery } from "@/src/infrastructure/http/handler";

/** Aggregates behind the dashboard charts: stock disposition, expiry horizon, activity. */
export async function GET(request: Request) {
  return handleQuery(request, (ctx) => getWarehouseDashboard(ctx));
}
