import { describe, expect, it } from "vitest";
import { QualityOrder } from "@/src/domain/quality/entities/QualityOrder";
import {
  assertResultSetComplete,
  assertResultValid,
  type InspectionTestDefinition,
} from "@/src/domain/quality/value-objects/InspectionResult";

const NOW = new Date("2026-08-03T03:00:00Z");

function order() {
  return QualityOrder.create({
    id: "qc-1",
    qcNumber: "QC-20260803-ABC123",
    materialId: "cocoa",
    lotId: "lot-1",
    supplierId: "Dairy Co",
    inspectionTemplateId: "tpl-1",
    inspectionTemplateVersion: 1,
  });
}

function started() {
  return order().start({ actorId: "qc-inspector", lotNumber: "MP-1", now: NOW });
}

function test(overrides: Partial<InspectionTestDefinition> = {}): InspectionTestDefinition {
  return {
    id: "test-1",
    code: "PACKAGING_CONDITION",
    name: "Packaging Condition",
    resultType: "BOOLEAN",
    isRequired: true,
    unit: null,
    minimumValue: null,
    maximumValue: null,
    allowedValues: [],
    failureBlocksPass: true,
    displayOrder: 1,
    ...overrides,
  };
}

describe("QualityOrder state machine", () => {
  it("starts only from WAITING_FOR_QC or RETEST_REQUIRED", () => {
    const target = started();
    expect(target.status).toBe("IN_INSPECTION");
    expect(() => target.start({ actorId: "qc-inspector", lotNumber: "MP-1", now: NOW })).toThrowError(
      /not waiting for inspection/,
    );
  });

  it("refuses to start when the confirmed lot number does not match", () => {
    expect(() =>
      order().start({ actorId: "qc", lotNumber: "MP-1", confirmedLotNumber: "MP-2", now: NOW }),
    ).toThrowError(/does not match/);
  });

  it("makes the lot FEFO ready on pass and rejected on fail", () => {
    const passed = started().finalize({
      decision: "PASS",
      quantities: QualityOrder.splitQuantities("PASS", 20),
      actorId: "qc",
      now: NOW,
    });
    expect(passed.status).toBe("PASSED");
    expect(passed.lotOutcome()).toEqual({ status: "READY_PICK", qcStatus: "PASSED" });

    const failed = started().finalize({
      decision: "REJECT",
      quantities: QualityOrder.splitQuantities("REJECT", 20),
      actorId: "qc",
      now: NOW,
      failureCategory: "Contamination",
      failureReason: "Torn sacks",
    });
    expect(failed.status).toBe("FAILED");
    expect(failed.finalResult).toBe("FAIL");
    expect(failed.lotOutcome()).toEqual({ status: "QC_REJECTED", qcStatus: "REJECTED" });
  });

  it("requires a failure category and reason for any negative verdict", () => {
    expect(() =>
      started().finalize({
        decision: "REJECT",
        quantities: QualityOrder.splitQuantities("REJECT", 20),
        actorId: "qc",
        now: NOW,
      }),
    ).toThrowError(/Failure category and reason are required/);
  });

  it("splits a partial pass and keeps the balance consistent", () => {
    const quantities = QualityOrder.splitQuantities("PARTIAL_PASS", 20, {
      inspectedUnits: 20,
      passedUnits: 15,
      rejectedUnits: 5,
    });
    expect(quantities).toEqual({ inspectedUnits: 20, passedUnits: 15, rejectedUnits: 5 });

    expect(() =>
      QualityOrder.splitQuantities("PARTIAL_PASS", 20, { inspectedUnits: 20, passedUnits: 15, rejectedUnits: 2 }),
    ).toThrowError(/must equal inspected quantity/);
    expect(() =>
      QualityOrder.splitQuantities("PARTIAL_PASS", 20, { inspectedUnits: 25, passedUnits: 20, rejectedUnits: 5 }),
    ).toThrowError(/exceeds the available balance/);
    expect(() =>
      QualityOrder.splitQuantities("PARTIAL_PASS", 20, { inspectedUnits: 20, passedUnits: 20, rejectedUnits: 0 }),
    ).toThrowError(/requires a rejected quantity/);
  });

  it("routes a retest back into inspection", () => {
    const retest = started().requestRetest({
      reason: "Lab recheck",
      dueAt: new Date("2026-08-05T00:00:00Z"),
      now: NOW,
    });
    expect(retest.status).toBe("RETEST_REQUIRED");
    expect(retest.lotOutcome().status).toBe("RETEST_REQUIRED");
    expect(retest.start({ actorId: "qc", lotNumber: "MP-1", now: NOW }).status).toBe("IN_INSPECTION");
  });

  it("rejects a retest due date in the past", () => {
    expect(() =>
      started().requestRetest({ reason: "Lab recheck", dueAt: new Date("2026-08-01T00:00:00Z"), now: NOW }),
    ).toThrowError(/must be in the future/);
  });

  it("reopens a completed order and clears the verdict", () => {
    const passed = started().finalize({
      decision: "PASS",
      quantities: QualityOrder.splitQuantities("PASS", 20),
      actorId: "qc",
      now: NOW,
    });
    const reopened = passed.reopen({ reason: "Wrong lot inspected" });
    expect(reopened.status).toBe("IN_INSPECTION");
    expect(reopened.finalResult).toBeNull();
    expect(reopened.snapshot().passedUnits).toBeNull();
  });

  it("cannot reopen an order that was never completed", () => {
    expect(() => started().reopen({ reason: "x" })).toThrowError(/Only a completed QC order/);
  });

  it("cancels an open order and refuses to cancel a terminal one", () => {
    const cancelled = started().cancel({ reason: "Wrong delivery", actorId: "qc", now: NOW });
    expect(cancelled.status).toBe("CANCELLED");
    expect(cancelled.lotOutcome()).toEqual({ status: "PENDING_QC", qcStatus: "PENDING" });
    expect(() => cancelled.cancel({ reason: "again", actorId: "qc", now: NOW })).toThrowError(/Only an open QC order/);
  });

  it("guards against a stale client version", () => {
    const target = started();
    expect(() => target.assertVersion(1)).toThrowError(/changed/);
    expect(() => target.assertVersion(0)).not.toThrow();
    expect(() => target.assertVersion(undefined)).not.toThrow();
  });
});

describe("inspection results", () => {
  it("validates by result type", () => {
    expect(() => assertResultValid(test(), { testDefinitionId: "test-1", resultStatus: "PASS" })).toThrowError(
      /boolean/,
    );
    expect(() =>
      assertResultValid(test({ resultType: "NUMERIC", minimumValue: 30 }), {
        testDefinitionId: "test-1",
        resultStatus: "PASS",
        numericValue: 10,
      }),
    ).toThrowError(/below the minimum/);
    expect(() =>
      assertResultValid(test({ resultType: "CHOICE", allowedValues: ["PASS", "FAIL"] }), {
        testDefinitionId: "test-1",
        resultStatus: "PASS",
        choiceValue: "MAYBE",
      }),
    ).toThrowError(/invalid choice/);
  });

  it("requires a note when a mandatory test is marked not applicable", () => {
    expect(() =>
      assertResultValid(test(), { testDefinitionId: "test-1", resultStatus: "NOT_APPLICABLE" }),
    ).toThrowError(/requires a note/);
    expect(() =>
      assertResultValid(test(), { testDefinitionId: "test-1", resultStatus: "NOT_APPLICABLE", note: "n/a for bulk" }),
    ).not.toThrow();
  });

  it("blocks a pass when a mandatory test is missing", () => {
    expect(() =>
      assertResultSetComplete({ tests: [test()], results: [], attachmentCount: 0, allowFailures: false }),
    ).toThrowError(/mandatory inspection item/);
  });

  it("blocks a pass when a blocking test failed, but allows a rejection", () => {
    const results = [{ testDefinitionId: "test-1", resultStatus: "FAIL" as const, booleanValue: false }];
    expect(() =>
      assertResultSetComplete({ tests: [test()], results, attachmentCount: 0, allowFailures: false }),
    ).toThrowError(/blocking inspection test failed/);
    expect(() =>
      assertResultSetComplete({ tests: [test()], results, attachmentCount: 0, allowFailures: true }),
    ).not.toThrow();
  });

  it("requires an attachment when a document test is mandatory", () => {
    expect(() =>
      assertResultSetComplete({
        tests: [test({ resultType: "DOCUMENT" })],
        results: [{ testDefinitionId: "test-1", resultStatus: "PASS" }],
        attachmentCount: 0,
        allowFailures: false,
      }),
    ).toThrowError(/required QC document is missing/);
  });
});
