import type { CountPlan } from "../../domain/counting/entities/CountPlan";
import type { CountPlanListItem } from "./ports/ICountRepository";

export function toCountPlanView(plan: CountPlan) {
  const props = plan.snapshot();
  const pending = plan.linesNeedingApproval();
  return {
    id: props.id,
    planNumber: props.planNumber,
    name: props.name,
    status: props.status,
    varianceThresholdUnits: props.varianceThresholdUnits,
    scheduledAt: props.scheduledAt.toISOString(),
    postedAt: props.postedAt?.toISOString() ?? null,
    postedBy: props.postedBy,
    cancelledAt: props.cancelledAt?.toISOString() ?? null,
    createdBy: props.createdBy,
    version: props.version,
    /** Non-empty means Post is blocked until a supervisor signs the variances off. */
    pendingApprovals: pending.map((line) => ({
      taskId: line.taskId,
      lineId: line.id,
      lotNumber: line.lotNumber,
      varianceUnits: line.varianceUnits,
    })),
    tasks: props.tasks.map((task) => ({
      id: task.id,
      zoneId: task.zoneId,
      qrZoneCode: task.qrZoneCode,
      containerCode: task.containerCode,
      status: task.status,
      countedBy: task.countedBy,
      countedAt: task.countedAt?.toISOString() ?? null,
      lines: task.lines.map((line) => ({
        id: line.id,
        lotId: line.lotId,
        lotNumber: line.lotNumber,
        systemUnits: line.systemUnits,
        countedUnits: line.countedUnits,
        varianceUnits: line.varianceUnits,
        note: line.note,
        approvedBy: line.approvedBy,
        approvedAt: line.approvedAt?.toISOString() ?? null,
        needsApproval:
          Math.abs(line.varianceUnits) > props.varianceThresholdUnits && !line.approvedBy,
      })),
    })),
  };
}

export function toCountPlanListItemView(item: CountPlanListItem) {
  return {
    ...item,
    scheduledAt: item.scheduledAt.toISOString(),
    postedAt: item.postedAt?.toISOString() ?? null,
    detailPath: `/cycle-count/${item.id}`,
  };
}
