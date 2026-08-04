import type { InspectionResultType } from "../../domain/quality/value-objects/InspectionResult";

export type DefaultInspectionTest = {
  code: string;
  name: string;
  description: string;
  resultType: InspectionResultType;
  isRequired: boolean;
  unit?: string;
  minimumValue?: number;
  maximumValue?: number;
  allowedValues?: string[];
  failureBlocksPass: boolean;
};

/**
 * Receiving inspection checklist provisioned for a material that has no template
 * yet. Ported from rm-wms so QC behaviour matches the reference implementation;
 * per-material templates supersede it once configured.
 */
export const DEFAULT_INSPECTION_TESTS: DefaultInspectionTest[] = [
  {
    code: "PACKAGING_CONDITION",
    name: "Packaging Condition",
    description: "Check that packaging is intact and clean.",
    resultType: "BOOLEAN",
    isRequired: true,
    failureBlocksPass: true,
  },
  {
    code: "LABEL_MATERIAL_MATCH",
    name: "Label and Material Match",
    description: "Verify label and received material match.",
    resultType: "BOOLEAN",
    isRequired: true,
    failureBlocksPass: true,
  },
  {
    code: "LOT_NUMBER_MATCH",
    name: "Lot Number Match",
    description: "Verify supplier lot against receiving documents.",
    resultType: "BOOLEAN",
    isRequired: true,
    failureBlocksPass: true,
  },
  {
    code: "REMAINING_SHELF_LIFE",
    name: "Remaining Shelf Life",
    description: "Verify remaining shelf life against the expiry date recorded at receiving.",
    resultType: "NUMERIC",
    isRequired: true,
    unit: "days",
    minimumValue: 0,
    failureBlocksPass: true,
  },
  {
    code: "APPEARANCE",
    name: "Appearance",
    description: "Record the visual result.",
    resultType: "CHOICE",
    isRequired: true,
    allowedValues: ["PASS", "FAIL", "NOT_APPLICABLE"],
    failureBlocksPass: true,
  },
  {
    code: "ADDITIONAL_NOTES",
    name: "Additional Notes",
    description: "Record any additional observation.",
    resultType: "TEXT",
    isRequired: false,
    failureBlocksPass: false,
  },
];
