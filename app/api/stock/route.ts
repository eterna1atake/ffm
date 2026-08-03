import { listStock } from "@/src/application/inventory/use-cases/GetInventoryOverview";
import { handleQuery } from "@/src/infrastructure/http/handler";
import { searchParam } from "@/src/infrastructure/http/request";

export async function GET(request: Request) {
  return handleQuery(request, (ctx) =>
    listStock(ctx, {
      materialId: searchParam(request, "materialId"),
      zoneId: searchParam(request, "zoneId"),
      onlyEligible: searchParam(request, "eligible") === "true",
    }),
  );
}
