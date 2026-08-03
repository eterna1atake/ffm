import { DomainError } from "../../shared/errors/DomainError";

export type InspectionResultType = "BOOLEAN" | "NUMERIC" | "TEXT" | "CHOICE" | "DOCUMENT";
export type InspectionResultStatus = "PASS" | "FAIL" | "NOT_APPLICABLE";

export type InspectionTestDefinition = {
  id: string;
  code: string;
  name: string;
  resultType: InspectionResultType;
  isRequired: boolean;
  unit: string | null;
  minimumValue: number | null;
  maximumValue: number | null;
  allowedValues: string[];
  failureBlocksPass: boolean;
  displayOrder: number;
};

export type InspectionResultInput = {
  testDefinitionId: string;
  resultStatus: InspectionResultStatus;
  booleanValue?: boolean | null;
  numericValue?: number | null;
  textValue?: string | null;
  choiceValue?: string | null;
  note?: string | null;
};

const STATUSES: InspectionResultStatus[] = ["PASS", "FAIL", "NOT_APPLICABLE"];

/**
 * Validates one recorded test result against its definition.
 * Kept separate from the QualityOrder aggregate so it can be reused by the
 * pre-flight `validate` endpoint without loading the whole order.
 */
export function assertResultValid(test: InspectionTestDefinition, result: InspectionResultInput) {
  if (!STATUSES.includes(result.resultStatus)) {
    throw new DomainError("RESULT_INVALID", `Invalid result status for ${test.name}.`, { testCode: test.code });
  }

  if (result.resultStatus === "NOT_APPLICABLE") {
    if (test.isRequired && !result.note?.trim()) {
      throw new DomainError("RESULT_INVALID", `${test.name} requires a note when marked Not Applicable.`, {
        testCode: test.code,
      });
    }
    return;
  }

  switch (test.resultType) {
    case "BOOLEAN":
      if (typeof result.booleanValue !== "boolean") {
        throw new DomainError("RESULT_INVALID", `${test.name} requires a boolean result.`, { testCode: test.code });
      }
      return;
    case "NUMERIC": {
      const value = result.numericValue;
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new DomainError("RESULT_INVALID", `${test.name} requires a numeric result.`, { testCode: test.code });
      }
      if (test.minimumValue !== null && value < test.minimumValue) {
        throw new DomainError("RESULT_OUT_OF_SPEC", `${test.name} is below the minimum specification.`, {
          testCode: test.code,
          value,
          minimum: test.minimumValue,
        });
      }
      if (test.maximumValue !== null && value > test.maximumValue) {
        throw new DomainError("RESULT_OUT_OF_SPEC", `${test.name} is above the maximum specification.`, {
          testCode: test.code,
          value,
          maximum: test.maximumValue,
        });
      }
      return;
    }
    case "TEXT":
      if (!result.textValue?.trim()) {
        throw new DomainError("RESULT_INVALID", `${test.name} requires text.`, { testCode: test.code });
      }
      return;
    case "CHOICE":
      if (!result.choiceValue || !test.allowedValues.includes(result.choiceValue)) {
        throw new DomainError("RESULT_INVALID", `${test.name} has an invalid choice.`, {
          testCode: test.code,
          allowedValues: test.allowedValues,
        });
      }
      return;
    case "DOCUMENT":
      return;
  }
}

/**
 * Gate for a PASS decision: every mandatory test recorded, no blocking failure.
 * `allowFailures` is set when partially passing or rejecting — the verdict is
 * already negative, so a failed blocking test must not abort the transition.
 */
export function assertResultSetComplete(input: {
  tests: readonly InspectionTestDefinition[];
  results: readonly (InspectionResultInput & { failureBlocksPass?: boolean })[];
  attachmentCount: number;
  allowFailures: boolean;
}) {
  const recorded = new Map(input.results.map((result) => [result.testDefinitionId, result]));

  const missing = input.tests.filter((test) => test.isRequired && !recorded.has(test.id));
  if (missing.length) {
    throw new DomainError(
      "MANDATORY_TEST_INCOMPLETE",
      `${missing.length} mandatory inspection item(s) have not been completed.`,
      { missing: missing.map((test) => test.code) },
    );
  }

  for (const test of input.tests) {
    const result = recorded.get(test.id);
    if (result) assertResultValid(test, result);
  }

  const needsDocument = input.tests.some((test) => test.isRequired && test.resultType === "DOCUMENT");
  if (needsDocument && input.attachmentCount === 0) {
    throw new DomainError("RESULT_INVALID", "A required QC document is missing.");
  }

  if (input.allowFailures) return;

  const blocking = input.tests.filter(
    (test) => test.failureBlocksPass && recorded.get(test.id)?.resultStatus === "FAIL",
  );
  if (blocking.length) {
    throw new DomainError("BLOCKING_TEST_FAILED", undefined, { tests: blocking.map((test) => test.code) });
  }
}
