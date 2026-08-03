import { DomainError } from "../../../domain/shared/errors/DomainError";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toPickListItemView, toPickOrderView } from "../dto";

const OPEN_STATUSES = ["DRAFT", "PLANNED", "RESERVED", "IN_PROGRESS", "EXCEPTION"];
const HISTORY_STATUSES = ["COMPLETED", "PARTIALLY_PICKED", "CANCELLED"];

export async function listPickOrders(
  ctx: UseCaseContext,
  input?: { scope?: "OPEN" | "HISTORY" | "ALL"; materialId?: string; limit?: number },
) {
  const scope = input?.scope ?? "ALL";
  const items = await ctx.uow.picking.list({
    status: scope === "OPEN" ? OPEN_STATUSES : scope === "HISTORY" ? HISTORY_STATUSES : undefined,
    materialId: input?.materialId,
    limit: input?.limit,
  });
  return { items: items.map(toPickListItemView) };
}

export async function getPickOrder(ctx: UseCaseContext, input: { pickOrderId: string }) {
  const order = await ctx.uow.picking.findById(input.pickOrderId);
  if (!order) throw new DomainError("PICK_NOT_FOUND", undefined, input);
  return toPickOrderView(order, ctx.calendar, ctx.clock.now());
}

/** Drives the "you have a pick in progress" guard. */
export async function getActivePickOrder(ctx: UseCaseContext) {
  const props = await ctx.uow.picking.findActiveForUser(ctx.actor.id);
  return {
    active: Boolean(props),
    pick: props ? toPickOrderView(props, ctx.calendar, ctx.clock.now()) : null,
  };
}
