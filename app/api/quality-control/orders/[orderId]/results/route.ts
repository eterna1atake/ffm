import { z } from "zod";
import { saveInspectionResults } from "@/src/application/quality/use-cases/InspectQualityOrder";
import { handleMutation } from "@/src/infrastructure/http/handler";
import { readJson } from "@/src/infrastructure/http/request";

export const resultSchema = z.object({
  testDefinitionId: z.string().min(1),
  resultStatus: z.enum(["PASS", "FAIL", "NOT_APPLICABLE"]),
  booleanValue: z.boolean().nullish(),
  numericValue: z.number().nullish(),
  textValue: z.string().max(2000).nullish(),
  choiceValue: z.string().max(100).nullish(),
  note: z.string().max(2000).nullish(),
});

const schema = z.object({
  results: z.array(resultSchema).min(1),
  attachments: z
    .array(
      z.object({
        fileName: z.string().min(1).max(255),
        fileType: z.string().min(1).max(100),
        fileSize: z.number().int().nonnegative(),
        storageKey: z.string().min(1).max(500),
        testResultId: z.string().optional(),
      }),
    )
    .optional(),
  version: z.number().int().nonnegative().optional(),
});

export async function PUT(request: Request, ctx: RouteContext<"/api/quality-control/orders/[orderId]/results">) {
  const { orderId } = await ctx.params;
  return handleMutation(request, async (useCase) =>
    saveInspectionResults(useCase, { orderId, ...(await readJson(request, schema)) }),
  );
}
