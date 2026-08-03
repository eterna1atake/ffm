import type { ProductionBatch } from "../../domain/production/entities/ProductionBatch";
import type { UseCaseContext } from "../shared/UseCaseContext";
import type { ProductionBatchListItem, TraceabilityRow } from "./ports/IProductionRepository";

export function toBatchView(batch: ProductionBatch) {
  const props = batch.snapshot();
  const byLine = new Map(props.bomLines.map((line) => [line.id, line]));
  return {
    id: props.id,
    batchNumber: props.batchNumber,
    productSku: props.productSku,
    productName: props.productName,
    plannedUnits: props.plannedUnits,
    status: props.status,
    scheduledAt: props.scheduledAt.toISOString(),
    startedAt: props.startedAt?.toISOString() ?? null,
    completedAt: props.completedAt?.toISOString() ?? null,
    cancelledAt: props.cancelledAt?.toISOString() ?? null,
    note: props.note,
    createdBy: props.createdBy,
    version: props.version,
    bom: props.bomLines.map((line) => ({
      id: line.id,
      materialId: line.materialId,
      unitsPerBatch: line.unitsPerBatch,
      requiredUnits: line.requiredUnits,
    })),
    issues: props.issues.map((issue) => ({
      id: issue.id,
      materialId: issue.materialId,
      requiredUnits: issue.requiredUnits,
      issuedUnits: issue.issuedUnits,
      outstandingUnits: Math.max(issue.requiredUnits - issue.issuedUnits, 0),
      status: issue.status,
      pickOrderId: issue.pickOrderId,
      issuedAt: issue.issuedAt?.toISOString() ?? null,
      issuedBy: issue.issuedBy,
      unitsPerBatch: byLine.get(issue.bomLineId)?.unitsPerBatch ?? null,
    })),
  };
}

export function toBatchListItemView(item: ProductionBatchListItem) {
  return {
    ...item,
    scheduledAt: item.scheduledAt.toISOString(),
    startedAt: item.startedAt?.toISOString() ?? null,
    completedAt: item.completedAt?.toISOString() ?? null,
    detailPath: `/production/${item.id}`,
  };
}

export function toTraceabilityView(row: TraceabilityRow, ctx: UseCaseContext) {
  const now = ctx.clock.now();
  return {
    materialId: row.materialId,
    materialSku: row.materialSku,
    materialName: row.materialName,
    requiredUnits: row.requiredUnits,
    issuedUnits: row.issuedUnits,
    issueStatus: row.issueStatus,
    pickOrderId: row.pickOrderId,
    pickNumber: row.pickNumber,
    pickStatus: row.pickStatus,
    lots: row.lots.map((lot) => ({
      lotId: lot.lotId,
      lotNumber: lot.lotNumber,
      supplierName: lot.supplierName,
      expiryAt: lot.expiryAt.toISOString(),
      expiryState: ctx.calendar.state(lot.expiryAt, now),
      receivedAt: lot.receivedAt.toISOString(),
      pickedUnits: lot.pickedUnits,
      location: `${lot.containerCode} · ${lot.qrZoneCode}`,
      confirmedAt: lot.confirmedAt?.toISOString() ?? null,
    })),
  };
}
