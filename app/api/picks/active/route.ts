import { getActivePickOrder } from "@/src/application/picking/use-cases/GetPickOrders";
import { handleQuery } from "@/src/infrastructure/http/handler";

export async function GET(request: Request) {
  return handleQuery(request, (ctx) => getActivePickOrder(ctx));
}
