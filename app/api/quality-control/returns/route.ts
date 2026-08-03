import { listReturns } from "@/src/application/quality/use-cases/ManageReturn";
import { handleQuery } from "@/src/infrastructure/http/handler";
import { searchParam } from "@/src/infrastructure/http/request";

export async function GET(request: Request) {
  return handleQuery(request, (ctx) =>
    listReturns(ctx, { search: searchParam(request, "search"), status: searchParam(request, "status") }),
  );
}
