import { listPickableMaterials } from "@/src/application/picking/use-cases/PlanPickOrder";
import { handleQuery } from "@/src/infrastructure/http/handler";

/** Materials with FEFO-ready stock, for the pick request form. */
export async function GET(request: Request) {
  return handleQuery(request, (ctx) => listPickableMaterials(ctx));
}
