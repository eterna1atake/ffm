import type { WarehouseCalendar } from "../../domain/shared/services/WarehouseCalendar";
import type { ReturnPreparation } from "../../domain/quality/entities/ReturnPreparation";
import type { QualityListItem, QualityOrderView } from "./ports/IQualityRepository";

export function toQualityListItemView(item: QualityListItem, calendar: WarehouseCalendar, now: Date) {
  return {
    id: item.id,
    qcNumber: item.qcNumber,
    status: item.status,
    priority: item.priority,
    assignedTo: item.assignedTo,
    materialSku: item.materialSku,
    materialName: item.materialName,
    displayUnit: item.displayUnit,
    lotNumber: item.lotNumber,
    expiryAt: item.expiryAt.toISOString(),
    expiryState: calendar.state(item.expiryAt, now),
    daysUntilExpiry: calendar.daysUntil(item.expiryAt, now),
    receivedAt: item.receivedAt.toISOString(),
    onHandUnits: item.onHandUnits,
    containerCode: item.containerCode,
    zoneNumber: item.zoneNumber,
    lotStatus: item.lotStatus,
    finalResult: item.finalResult,
    completedAt: item.completedAt?.toISOString() ?? null,
    updatedAt: item.updatedAt.toISOString(),
    returnStatus: item.returnStatus,
    detailPath: `/quality-control/${item.id}`,
  };
}

/**
 * Sort order chosen for the floor, not for the database: whatever needs an
 * inspector's attention soonest comes first, then earliest expiry.
 */
export function qcActionPriority(item: { status: string; returnStatus: string | null }) {
  if (item.status === "IN_INSPECTION") return 1;
  if (item.status === "WAITING_FOR_QC" || item.status === "RETEST_REQUIRED") return 2;
  if (item.status === "FAILED" && item.returnStatus !== "RETURNED") return 3;
  if (item.status === "PARTIALLY_PASSED") return 4;
  if (item.status === "PASSED") return 5;
  return 6;
}

export function toReturnView(preparation: ReturnPreparation | ReturnType<ReturnPreparation["snapshot"]>) {
  const props = "snapshot" in preparation ? preparation.snapshot() : preparation;
  return {
    ...props,
    pickupDate: props.pickupDate?.toISOString() ?? null,
    preparedAt: props.preparedAt?.toISOString() ?? null,
    returnedAt: props.returnedAt?.toISOString() ?? null,
  };
}

export function toQualityOrderView(view: QualityOrderView, calendar: WarehouseCalendar, now: Date) {
  const { order, lot, template } = view;
  return {
    id: order.id,
    qcNumber: order.qcNumber,
    status: order.status,
    priority: order.priority,
    assignedTo: order.assignedTo,
    supplierId: order.supplierId,
    confirmedLotNumber: order.confirmedLotNumber,
    inspectedUnits: order.inspectedUnits,
    passedUnits: order.passedUnits,
    rejectedUnits: order.rejectedUnits,
    finalResult: order.finalResult,
    failureCategory: order.failureCategory,
    failureReason: order.failureReason,
    resultNote: order.resultNote,
    retestReason: order.retestReason,
    retestDueAt: order.retestDueAt?.toISOString() ?? null,
    startedAt: order.startedAt?.toISOString() ?? null,
    completedAt: order.completedAt?.toISOString() ?? null,
    cancelledAt: order.cancelledAt?.toISOString() ?? null,
    cancelledReason: order.cancelledReason,
    inspectedBy: order.inspectedBy,
    version: order.version,
    receipt: view.receipt,
    material: view.material,
    lot: {
      id: lot.id,
      lotNumber: lot.lotNumber,
      expiryAt: lot.expiryAt.toISOString(),
      expiryDateKey: calendar.dateKey(lot.expiryAt),
      expiryState: calendar.state(lot.expiryAt, now),
      daysUntilExpiry: calendar.daysUntil(lot.expiryAt, now),
      isPickableByExpiry: calendar.isPickable(lot.expiryAt, now),
      receivedAt: lot.receivedAt.toISOString(),
      status: lot.status,
      qcStatus: lot.qcStatus,
      onHandUnits: lot.onHandUnits,
      reservedUnits: lot.reservedUnits,
      locations: lot.stockLines.map((line) => ({
        stockLineId: line.stockLineId,
        containerCode: line.containerCode,
        zoneNumber: line.zoneNumber,
        qrZoneCode: line.qrZoneCode,
        quantityUnits: line.quantityUnits,
        reservedUnits: line.reservedUnits,
      })),
    },
    template: {
      id: template.id,
      code: template.code,
      name: template.name,
      version: template.version,
    },
    tests: template.tests.map((test) => {
      const result = view.results.find((item) => item.testDefinitionId === test.id);
      return {
        ...test,
        result: result
          ? {
              id: result.id,
              resultStatus: result.resultStatus,
              booleanValue: result.booleanValue ?? null,
              numericValue: result.numericValue ?? null,
              textValue: result.textValue ?? null,
              choiceValue: result.choiceValue ?? null,
              note: result.note ?? null,
              testedBy: result.testedBy,
              testedAt: result.testedAt.toISOString(),
            }
          : null,
      };
    }),
    attachmentCount: view.attachmentCount,
    returnPreparation: view.returnPreparation ? toReturnView(view.returnPreparation) : null,
  };
}
