import { listRemovableStock } from "@/src/application/inventory/use-cases/RemoveStock";
import { handleQuery } from "@/src/infrastructure/http/handler";
import { searchParam } from "@/src/infrastructure/http/request";

/** Disposal worklist: expired or QC-rejected lots that still hold stock. */
export async function GET(request: Request) {
  const category = searchParam(request, "category")?.toUpperCase();
  return handleQuery(request, (ctx) =>
    listRemovableStock(ctx, {
      category: category === "EXPIRED" || category === "QC_REJECTED" ? category : undefined,
      search: searchParam(request, "search"),
    }),
  );
}
