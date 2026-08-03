import { listQualityOrders } from "@/src/application/quality/use-cases/GetQualityOrders";
import { handleQuery } from "@/src/infrastructure/http/handler";
import { searchParam } from "@/src/infrastructure/http/request";

const VIEWS = ["ALL", "PENDING", "PASSED", "REJECTED", "EXPIRED"] as const;

export async function GET(request: Request) {
  const raw = searchParam(request, "view")?.toUpperCase();
  const view = (VIEWS as readonly string[]).includes(raw ?? "") ? (raw as (typeof VIEWS)[number]) : "ALL";
  const zone = Number(searchParam(request, "zone"));

  return handleQuery(request, (ctx) =>
    listQualityOrders(ctx, {
      view,
      search: searchParam(request, "search"),
      containerCode: searchParam(request, "container"),
      zoneNumber: Number.isFinite(zone) && zone > 0 ? zone : undefined,
    }),
  );
}
