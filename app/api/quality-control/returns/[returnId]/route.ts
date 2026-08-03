import { z } from "zod";
import { getReturnDetail, updateReturn } from "@/src/application/quality/use-cases/ManageReturn";
import { handleMutation, handleQuery } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

const patchSchema = z.object({
  returnZoneId: z.string().max(100).nullish(),
  packageCount: z.number().int().positive().nullish(),
  packagingNote: z.string().max(2000).nullish(),
  returnNote: z.string().max(2000).nullish(),
  supplierReference: z.string().max(100).nullish(),
  pickupDate: z.string().nullish(),
});

export async function GET(request: Request, ctx: RouteContext<"/api/quality-control/returns/[returnId]">) {
  const { returnId } = await ctx.params;
  return handleQuery(request, (useCase) => getReturnDetail(useCase, { returnId }));
}

export async function PATCH(request: Request, ctx: RouteContext<"/api/quality-control/returns/[returnId]">) {
  const { returnId } = await ctx.params;
  return handleMutation(request, async (useCase) => {
    const body = await readJson(request, patchSchema);
    return updateReturn(useCase, {
      returnId,
      ...body,
      pickupDate: body.pickupDate === undefined ? undefined : body.pickupDate ? new Date(body.pickupDate) : null,
    });
  });
}
