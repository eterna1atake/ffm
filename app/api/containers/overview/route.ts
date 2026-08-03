import { getContainerOverview } from "@/src/application/inventory/use-cases/GetInventoryOverview";
import { handleQuery } from "@/src/infrastructure/http/handler";

export async function GET(request: Request) {
  return handleQuery(request, (ctx) => getContainerOverview(ctx));
}
