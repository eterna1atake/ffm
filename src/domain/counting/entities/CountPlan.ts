import { DomainError } from "../../shared/errors/DomainError";
import { Units } from "../../shared/value-objects/Units";

export type CountPlanStatus = "PLANNED" | "IN_PROGRESS" | "REVIEW" | "POSTED" | "CANCELLED";
export type CountTaskStatus = "PLANNED" | "IN_PROGRESS" | "COUNTED" | "CANCELLED";

export type CountLineProps = {
  id: string;
  lotId: string;
  lotNumber: string;
  stockLineId: string | null;
  systemUnits: number;
  countedUnits: number | null;
  varianceUnits: number;
  note: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
};

export type CountTaskProps = {
  id: string;
  zoneId: string;
  qrZoneCode: string;
  containerCode: string;
  status: CountTaskStatus;
  countedBy: string | null;
  countedAt: Date | null;
  version: number;
  lines: CountLineProps[];
};

export type CountPlanProps = {
  id: string;
  planNumber: string;
  name: string;
  status: CountPlanStatus;
  varianceThresholdUnits: number;
  scheduledAt: Date;
  postedAt: Date | null;
  postedBy: string | null;
  cancelledAt: Date | null;
  createdBy: string;
  version: number;
  tasks: CountTaskProps[];
};

/**
 * Aggregate root of a cycle count.
 *
 *   PLANNED → IN_PROGRESS → REVIEW → POSTED
 *        └──────── CANCELLED ────────┘
 *
 * Counting is destructive to trust, not to stock: the variance is only turned into
 * an inventory adjustment at POSTED, and any line over the threshold needs a
 * supervisor's approval before that can happen.
 */
export class CountPlan {
  private constructor(private props: CountPlanProps) {}

  static rehydrate(props: CountPlanProps) {
    return new CountPlan(props);
  }

  static create(input: {
    id: string;
    planNumber: string;
    name: string;
    scheduledAt: Date;
    varianceThresholdUnits?: number;
    createdBy: string;
    tasks: Omit<CountTaskProps, "status" | "countedBy" | "countedAt" | "version" | "lines">[];
  }) {
    if (!input.tasks.length) {
      throw new DomainError("VALIDATION_FAILED", "A count plan needs at least one zone.");
    }
    if (!input.name.trim()) {
      throw new DomainError("VALIDATION_FAILED", "A count plan needs a name.", { field: "name" });
    }
    return new CountPlan({
      id: input.id,
      planNumber: input.planNumber,
      name: input.name.trim(),
      status: "PLANNED",
      varianceThresholdUnits: Units.of(input.varianceThresholdUnits ?? 0, "varianceThresholdUnits").value,
      scheduledAt: input.scheduledAt,
      postedAt: null,
      postedBy: null,
      cancelledAt: null,
      createdBy: input.createdBy,
      version: 0,
      tasks: input.tasks.map((task) => ({
        ...task,
        status: "PLANNED",
        countedBy: null,
        countedAt: null,
        version: 0,
        lines: [],
      })),
    });
  }

  get id() {
    return this.props.id;
  }
  get planNumber() {
    return this.props.planNumber;
  }
  get status() {
    return this.props.status;
  }
  get version() {
    return this.props.version;
  }
  get tasks(): readonly CountTaskProps[] {
    return this.props.tasks;
  }
  get varianceThresholdUnits() {
    return this.props.varianceThresholdUnits;
  }

  snapshot(): CountPlanProps {
    return {
      ...this.props,
      tasks: this.props.tasks.map((task) => ({ ...task, lines: task.lines.map((line) => ({ ...line })) })),
    };
  }

  /** Loads the system quantities the counter will be measured against. */
  startTask(input: {
    taskId: string;
    lines: { id: string; lotId: string; lotNumber: string; stockLineId: string; systemUnits: number }[];
  }) {
    if (this.props.status === "POSTED" || this.props.status === "CANCELLED") {
      throw new DomainError("INVALID_STATE_TRANSITION", "This count plan is closed.", { status: this.props.status });
    }
    const task = this.requireTask(input.taskId);
    if (task.status === "COUNTED") {
      throw new DomainError("INVALID_STATE_TRANSITION", "This zone has already been counted.", { taskId: task.id });
    }

    this.patchTask(task.id, {
      status: "IN_PROGRESS",
      lines: input.lines.map((line) => ({
        ...line,
        countedUnits: null,
        varianceUnits: 0,
        note: null,
        approvedBy: null,
        approvedAt: null,
      })),
    });
    this.props.status = "IN_PROGRESS";
    return this;
  }

  /**
   * Records the physical count. A lot that is present but not on the system is
   * recorded with `systemUnits: 0`, which produces a positive variance.
   */
  recordCount(input: {
    taskId: string;
    counts: { lotId: string; countedUnits: number; note?: string | null }[];
    actorId: string;
    now: Date;
  }) {
    const task = this.requireTask(input.taskId);
    if (task.status !== "IN_PROGRESS") {
      throw new DomainError("INVALID_STATE_TRANSITION", "Start the zone count before recording quantities.", {
        taskId: task.id,
        status: task.status,
      });
    }

    const byLot = new Map(input.counts.map((count) => [count.lotId, count]));
    const missing = [...byLot.keys()].filter((lotId) => !task.lines.some((line) => line.lotId === lotId));
    if (missing.length) {
      throw new DomainError("LOT_NOT_FOUND", "A counted lot is not part of this zone count.", { lotIds: missing });
    }

    const lines = task.lines.map((line) => {
      const count = byLot.get(line.lotId);
      if (!count) return line;
      const counted = Units.of(count.countedUnits, "countedUnits").value;
      return {
        ...line,
        countedUnits: counted,
        varianceUnits: counted - line.systemUnits,
        note: count.note?.trim() || null,
      };
    });

    const uncounted = lines.filter((line) => line.countedUnits === null);
    if (uncounted.length) {
      throw new DomainError("VALIDATION_FAILED", "Every lot in the zone must be counted.", {
        lotNumbers: uncounted.map((line) => line.lotNumber),
      });
    }

    this.patchTask(task.id, { status: "COUNTED", countedBy: input.actorId, countedAt: input.now, lines });
    if (this.props.tasks.every((item) => item.status === "COUNTED" || item.status === "CANCELLED")) {
      this.props.status = "REVIEW";
    }
    return this;
  }

  /** Lines whose variance exceeds the threshold and still lack an approval. */
  linesNeedingApproval() {
    return this.props.tasks.flatMap((task) =>
      task.lines
        .filter(
          (line) => Math.abs(line.varianceUnits) > this.props.varianceThresholdUnits && !line.approvedBy,
        )
        .map((line) => ({ taskId: task.id, ...line })),
    );
  }

  approveVariance(input: { taskId: string; lineId: string; actorId: string; now: Date }) {
    const task = this.requireTask(input.taskId);
    const line = task.lines.find((item) => item.id === input.lineId);
    if (!line) throw new DomainError("LOT_NOT_FOUND", "Count line was not found.", { lineId: input.lineId });

    this.patchTask(task.id, {
      lines: task.lines.map((item) =>
        item.id === input.lineId ? { ...item, approvedBy: input.actorId, approvedAt: input.now } : item,
      ),
    });
    return this;
  }

  /** Every variance settled — the caller may now write the adjustments. */
  post(input: { actorId: string; now: Date }) {
    if (this.props.status !== "REVIEW") {
      throw new DomainError("INVALID_STATE_TRANSITION", "Finish counting every zone before posting.", {
        status: this.props.status,
      });
    }
    const pending = this.linesNeedingApproval();
    if (pending.length) {
      throw new DomainError("FORBIDDEN_ROLE", "A supervisor must approve the variances above the threshold.", {
        lines: pending.map((line) => ({ lotNumber: line.lotNumber, varianceUnits: line.varianceUnits })),
      });
    }
    this.props.status = "POSTED";
    this.props.postedAt = input.now;
    this.props.postedBy = input.actorId;
    return this;
  }

  /** Non-zero variances to turn into ADJUSTMENT ledger rows. */
  adjustments() {
    return this.props.tasks.flatMap((task) =>
      task.lines
        .filter((line) => line.varianceUnits !== 0 && line.stockLineId)
        .map((line) => ({
          zoneId: task.zoneId,
          stockLineId: line.stockLineId!,
          lotId: line.lotId,
          lotNumber: line.lotNumber,
          varianceUnits: line.varianceUnits,
          systemUnits: line.systemUnits,
          countedUnits: line.countedUnits ?? 0,
          note: line.note,
        })),
    );
  }

  cancel(now: Date) {
    if (this.props.status === "POSTED") {
      throw new DomainError("INVALID_STATE_TRANSITION", "A posted count cannot be cancelled.");
    }
    this.props.status = "CANCELLED";
    this.props.cancelledAt = now;
    this.props.tasks = this.props.tasks.map((task) =>
      task.status === "COUNTED" ? task : { ...task, status: "CANCELLED" },
    );
    return this;
  }

  zoneIds() {
    return this.props.tasks.map((task) => task.zoneId);
  }

  private requireTask(taskId: string) {
    const task = this.props.tasks.find((item) => item.id === taskId);
    if (!task) throw new DomainError("ZONE_NOT_FOUND", "Count task was not found.", { taskId });
    return task;
  }

  private patchTask(taskId: string, patch: Partial<CountTaskProps>) {
    this.props.tasks = this.props.tasks.map((task) => (task.id === taskId ? { ...task, ...patch } : task));
  }
}
