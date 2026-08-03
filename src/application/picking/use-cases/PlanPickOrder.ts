import { FefoAllocator, type FefoPlan } from "../../../domain/inventory/services/FefoAllocator";
import { FefoEligibility } from "../../../domain/inventory/services/FefoEligibility";
import type { StockLot } from "../../../domain/inventory/entities/StockLot";
import { PickOrder } from "../../../domain/picking/entities/PickOrder";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toPickOrderView } from "../dto";

const PICK_ROLES = ["WAREHOUSE_OPERATOR"] as const;

function allocator(ctx: UseCaseContext) {
  // Built per call from the injected calendar so the timezone config is honoured.
  return new FefoAllocator(new FefoEligibility(ctx.calendar));
}

/** Materials that actually have FEFO-ready stock, with how much can be picked. */
export async function listPickableMaterials(ctx: UseCaseContext) {
  const now = ctx.clock.now();
  const [materials, candidates] = await Promise.all([
    ctx.uow.materials.listActive(),
    ctx.uow.stockReader.findPickCandidates({ now }),
  ]);
  const fefo = allocator(ctx);

  return {
    items: materials
      .map((material) => {
        const available = fefo.availableToPick(candidates, material.id, now).value;
        return {
          id: material.id,
          sku: material.sku,
          name: material.name,
          displayUnit: material.displayUnit,
          containerCode: material.containerCode,
          availableUnits: available,
          label: `${material.name} — ${available} ${material.displayUnit} available`,
          selectable: available > 0,
        };
      })
      .filter((item) => item.selectable),
  };
}

export type CreatePickOrderInput = {
  materialId: string;
  requestedUnits: number;
  note?: string | null;
  idempotencyKey: string;
};

/**
 * Creates the order and plans it immediately, so the picker never sees an empty
 * DRAFT. The requested quantity is checked against FEFO-ready stock up front —
 * asking for more than exists is a user error, not a shortage to resolve later.
 */
export async function createPickOrder(ctx: UseCaseContext, input: CreatePickOrderInput) {
  requireRole(ctx.actor, PICK_ROLES);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const claim = await ctx.uow.idempotency.begin<{ pick: ReturnType<typeof toPickOrderView> }>({
    scope: "picking.create",
    key: input.idempotencyKey,
    payload: { materialId: input.materialId, requestedUnits: input.requestedUnits, note: input.note ?? null },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return { ...claim.response, replayed: true };

  const material = await ctx.uow.materials.findById(input.materialId);
  if (!material) throw new DomainError("MATERIAL_NOT_FOUND", undefined, { materialId: input.materialId });

  const now = ctx.clock.now();
  const candidates = await ctx.uow.stockReader.findPickCandidates({ materialId: input.materialId, now });
  const fefo = allocator(ctx);
  const available = fefo.availableToPick(candidates, input.materialId, now).value;

  if (available <= 0) {
    throw new DomainError("INSUFFICIENT_STOCK", "No QC-approved stock is available for this material.", {
      materialId: input.materialId,
      availableUnits: 0,
    });
  }
  if (input.requestedUnits > available) {
    throw new DomainError(
      "INSUFFICIENT_STOCK",
      `Quantity cannot exceed available stock. Available to pick: ${available} ${material.displayUnit}.`,
      { materialId: input.materialId, requestedUnits: input.requestedUnits, availableUnits: available },
    );
  }

  const order = PickOrder.create({
    id: ctx.ids.next(),
    pickNumber: ctx.ids.documentNumber("PICK", now),
    materialId: material.id,
    materialSku: material.sku,
    materialName: material.name,
    displayUnit: material.displayUnit,
    requestedUnits: input.requestedUnits,
    requestedBy: ctx.actor.id,
    note: input.note,
  });

  await ctx.uow.picking.create(order, { idempotencyKey: input.idempotencyKey });
  const plan = fefo.allocate({
    candidates,
    materialId: material.id,
    requestedUnits: order.requestedUnits,
    now,
  });
  applyPlanToOrder(ctx, order, plan, candidates);
  await ctx.uow.picking.save(order, order.version);

  await ctx.uow.audit.record({
    action: "PICK_ORDER_CREATED",
    entity: "PickOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: {
      pickNumber: order.pickNumber,
      materialId: material.id,
      requestedUnits: order.requestedUnits,
      plannedLines: plan.lines.length,
      shortageUnits: plan.shortageUnits,
    },
  });

  const fresh = await reload(ctx, order.id);
  const result = { pick: fresh };
  await ctx.uow.idempotency.complete({
    scope: "picking.create",
    key: input.idempotencyKey,
    response: result,
    resourceId: order.id,
  });
  return { ...result, replayed: false };
}

/** Re-plans the outstanding remainder against current stock. */
export async function recalculatePickPlan(ctx: UseCaseContext, input: { pickOrderId: string }) {
  requireRole(ctx.actor, PICK_ROLES);

  const order = await loadForWrite(ctx, input.pickOrderId);
  const expectedVersion = order.version;
  const now = ctx.clock.now();

  await releaseOpenReservations(ctx, order);

  const candidates = await ctx.uow.stockReader.findPickCandidates({ materialId: order.materialId, now, lock: true });
  const plan = allocator(ctx).allocate({
    candidates,
    materialId: order.materialId,
    requestedUnits: Math.max(order.outstandingUnits(), 1),
    now,
  });
  applyPlanToOrder(ctx, order, plan, candidates);
  await ctx.uow.picking.save(order, expectedVersion);

  await ctx.uow.audit.record({
    action: "PICK_PLAN_RECALCULATED",
    entity: "PickOrder",
    entityId: order.id,
    actor: ctx.actor,
    details: { plannedLines: plan.lines.length, shortageUnits: plan.shortageUnits },
  });

  return reload(ctx, order.id);
}

export function applyPlanToOrder(
  ctx: UseCaseContext,
  order: PickOrder,
  plan: FefoPlan,
  candidates: readonly StockLot[],
) {
  const byLine = new Map(candidates.map((lot) => [lot.stockLineId, lot]));
  order.applyPlan({
    plan,
    idFor: () => ctx.ids.next(),
    lines: plan.lines.map((line) => {
      const lot = byLine.get(line.stockLineId);
      if (!lot) throw new DomainError("FEFO_PLAN_STALE", "The planned stock line disappeared.", { line });
      return {
        stockLineId: line.stockLineId,
        lotId: line.lotId,
        zoneId: line.zoneId,
        lotNumber: line.lotNumber,
        containerId: line.containerId,
        containerCode: line.containerCode,
        materialSku: lot.materialSku,
        qrZoneCode: line.qrZoneCode,
        zoneNumber: line.zoneNumber,
        plannedUnits: line.plannedUnits,
        effectiveExpiry: line.effectiveExpiry,
      };
    }),
  });
}

/** Frees every reservation the order still holds. Used by replan and cancel. */
export async function releaseOpenReservations(ctx: UseCaseContext, order: PickOrder) {
  for (const line of order.openReservations()) {
    if (line.status !== "RESERVED" && line.status !== "IN_PROGRESS") continue;
    const stockLine = await ctx.uow.stockReader.findStockLineById(line.stockLineId, { lock: true });
    if (!stockLine) continue;
    const outstanding = line.plannedUnits - line.pickedUnits;
    if (outstanding <= 0) continue;
    await ctx.uow.stockWriter.release({
      stockLineId: line.stockLineId,
      expectedVersion: stockLine.version,
      quantityUnits: Math.min(outstanding, stockLine.reserved.value),
    });
  }
}

export async function loadForWrite(ctx: UseCaseContext, pickOrderId: string) {
  const order = await ctx.uow.picking.findById(pickOrderId, { lock: true });
  if (!order) throw new DomainError("PICK_NOT_FOUND", undefined, { pickOrderId });
  return order;
}

export async function reload(ctx: UseCaseContext, pickOrderId: string) {
  const order = await ctx.uow.picking.findById(pickOrderId);
  if (!order) throw new DomainError("PICK_NOT_FOUND", undefined, { pickOrderId });
  return toPickOrderView(order, ctx.calendar, ctx.clock.now());
}
