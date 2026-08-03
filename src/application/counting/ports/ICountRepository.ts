import type { CountPlan } from "../../../domain/counting/entities/CountPlan";

export type CountPlanListItem = {
  id: string;
  planNumber: string;
  name: string;
  status: string;
  scheduledAt: Date;
  postedAt: Date | null;
  taskCount: number;
  countedTaskCount: number;
  varianceThresholdUnits: number;
};

export interface ICountRepository {
  create(plan: CountPlan, input: { idempotencyKey: string }): Promise<void>;

  findByIdempotencyKey(key: string): Promise<CountPlan | null>;

  findById(id: string, options?: { lock?: boolean }): Promise<CountPlan | null>;

  save(plan: CountPlan, expectedVersion: number): Promise<void>;

  list(query?: { status?: string[]; limit?: number }): Promise<CountPlanListItem[]>;

  /** Blocks or unblocks the zones under count so nothing moves mid-count. */
  setZoneBlocked(input: { zoneIds: string[]; blocked: boolean }): Promise<void>;
}
