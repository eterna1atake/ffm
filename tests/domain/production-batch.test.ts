import { describe, expect, it } from "vitest";
import { ProductionBatch } from "@/src/domain/production/entities/ProductionBatch";
import { BomExplosion } from "@/src/domain/production/services/BomExplosion";

const NOW = new Date("2026-08-03T05:00:00Z");

let counter = 0;
const nextId = () => `id-${++counter}`;

function batch(plannedUnits = 100) {
  const bom = BomExplosion.explode({
    plannedUnits,
    lines: [
      { materialId: "milk", unitsPerProducedUnit: 0.2 },
      { materialId: "sugar", unitsPerProducedUnit: 0.105 },
    ],
  });
  return ProductionBatch.create({
    id: "batch-1",
    batchNumber: "BATCH-20260803-AAA111",
    productSku: "ic-vanilla-1l",
    productName: "Vanilla Ice Cream 1L",
    plannedUnits,
    scheduledAt: NOW,
    createdBy: "supervisor",
    bomLines: bom.map((line) => ({ id: nextId(), ...line })),
  });
}

describe("BomExplosion", () => {
  it("rounds requirements up to whole units", () => {
    const lines = BomExplosion.explode({
      plannedUnits: 100,
      lines: [{ materialId: "sugar", unitsPerProducedUnit: 0.105 }],
    });
    expect(lines[0]).toEqual({ materialId: "sugar", unitsPerBatch: 10.5, requiredUnits: 11 });
  });

  it("rejects a bad recipe", () => {
    expect(() => BomExplosion.explode({ plannedUnits: 0, lines: [{ materialId: "a", unitsPerProducedUnit: 1 }] })).toThrowError(
      /whole number greater than zero/,
    );
    expect(() => BomExplosion.explode({ plannedUnits: 10, lines: [] })).toThrowError(/at least one BOM line/);
    expect(() =>
      BomExplosion.explode({
        plannedUnits: 10,
        lines: [
          { materialId: "a", unitsPerProducedUnit: 1 },
          { materialId: "a", unitsPerProducedUnit: 2 },
        ],
      }),
    ).toThrowError(/appears twice/);
    expect(() =>
      BomExplosion.explode({ plannedUnits: 10, lines: [{ materialId: "a", unitsPerProducedUnit: 0 }] }),
    ).toThrowError(/positive quantity/);
  });
});

describe("ProductionBatch", () => {
  it("normalises the product sku and starts PLANNED", () => {
    const target = batch();
    expect(target.status).toBe("PLANNED");
    expect(target.snapshot().productSku).toBe("IC-VANILLA-1L");
    expect(target.bomLines.map((line) => line.requiredUnits)).toEqual([20, 11]);
  });

  it("creates one pending issue per BOM line, idempotently", () => {
    const target = batch();
    target.requestMaterials({ idFor: nextId });
    expect(target.status).toBe("MATERIALS_REQUESTED");
    expect(target.issues).toHaveLength(2);

    const ids = target.issues.map((issue) => issue.id);
    target.requestMaterials({ idFor: nextId });
    expect(target.issues.map((issue) => issue.id)).toEqual(ids);
  });

  it("moves to IN_PROGRESS as soon as material physically arrives", () => {
    const target = batch();
    target.requestMaterials({ idFor: nextId });
    const issue = target.issues[0];
    target.attachPickOrder({ issueId: issue.id, pickOrderId: "pick-1" });
    expect(target.issues[0].status).toBe("PICKING");

    target.recordIssue({ issueId: issue.id, issuedUnits: 20, actorId: "operator", now: NOW });
    expect(target.status).toBe("IN_PROGRESS");
    expect(target.issues[0].status).toBe("ISSUED");
    expect(target.snapshot().startedAt).toEqual(NOW);
  });

  it("records a short delivery as PARTIALLY_ISSUED", () => {
    const target = batch();
    target.requestMaterials({ idFor: nextId });
    const issue = target.issues[0];
    target.recordIssue({ issueId: issue.id, issuedUnits: 15, actorId: "operator", now: NOW });
    expect(target.issues[0].status).toBe("PARTIALLY_ISSUED");
  });

  it("refuses to issue more than the batch needs", () => {
    const target = batch();
    target.requestMaterials({ idFor: nextId });
    expect(() =>
      target.recordIssue({ issueId: target.issues[0].id, issuedUnits: 99, actorId: "op", now: NOW }),
    ).toThrowError(/exceeds the batch requirement/);
  });

  it("refuses a second pick order on the same issue", () => {
    const target = batch();
    target.requestMaterials({ idFor: nextId });
    const issue = target.issues[0];
    target.attachPickOrder({ issueId: issue.id, pickOrderId: "pick-1" });
    expect(() => target.attachPickOrder({ issueId: issue.id, pickOrderId: "pick-2" })).toThrowError(
      /already has a pick order/,
    );
  });

  it("blocks completion while an issue is unresolved", () => {
    const target = batch();
    target.requestMaterials({ idFor: nextId });
    target.recordIssue({ issueId: target.issues[0].id, issuedUnits: 20, actorId: "op", now: NOW });
    expect(() => target.complete(NOW)).toThrowError(/Every material issue must be resolved/);

    target.recordIssue({ issueId: target.issues[1].id, issuedUnits: 11, actorId: "op", now: NOW });
    expect(target.complete(NOW).status).toBe("COMPLETED");
  });

  it("cancels outstanding issues and refuses to cancel a completed batch", () => {
    const target = batch();
    target.requestMaterials({ idFor: nextId });
    target.cancel(NOW);
    expect(target.status).toBe("CANCELLED");
    expect(target.issues.every((issue) => issue.status === "CANCELLED")).toBe(true);
    expect(() => target.requestMaterials({ idFor: nextId })).toThrowError(/no longer request materials/);
  });
});
