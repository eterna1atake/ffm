import type { PickOrder, PickOrderProps } from "../../../domain/picking/entities/PickOrder";

export type PickOrderListItem = {
  id: string;
  pickNumber: string;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  destination: string;
  requestedUnits: number;
  allocatedUnits: number;
  pickedUnits: number;
  shortageUnits: number;
  status: string;
  requestedBy: string;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  cancelledAt: Date | null;
};

export interface IPickRepository {
  create(order: PickOrder, input: { idempotencyKey: string }): Promise<void>;

  findByIdempotencyKey(key: string): Promise<PickOrder | null>;

  /** `lock` takes a row lock on the order — used by every mutating use case. */
  findById(id: string, options?: { lock?: boolean }): Promise<PickOrder | null>;

  /** Replaces the allocation set and the order header in one call. */
  save(order: PickOrder, expectedVersion: number): Promise<void>;

  /** Header-only update; leaves allocations untouched. */
  saveHeader(order: PickOrder, expectedVersion: number): Promise<void>;

  list(query?: { status?: string[]; requestedBy?: string; materialId?: string; limit?: number }): Promise<
    PickOrderListItem[]
  >;

  findActiveForUser(userId: string): Promise<PickOrderProps | null>;
}
