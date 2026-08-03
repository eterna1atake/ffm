import { DomainError } from "../../../domain/shared/errors/DomainError";
import type { UseCaseContext } from "../../shared/UseCaseContext";
import { toReceiptView, toSessionView, type ReceiptView, type ReceivingSessionView } from "../dto";

/** An id may address either an open session or an already-closed receipt. */
export async function getReceiving(
  ctx: UseCaseContext,
  input: { id: string },
): Promise<ReceivingSessionView | ReceiptView> {
  const session = await ctx.uow.inbound.findSessionById(input.id);
  if (session?.isActive) return toSessionView(session);

  const receipt = await ctx.uow.inbound.findReceiptById(input.id);
  if (receipt) return toReceiptView(receipt);

  throw new DomainError("RECEIPT_NOT_FOUND", undefined, { id: input.id });
}

/** Drives the "you have an unfinished receipt" guard in the UI. */
export async function getActiveReceivingSession(ctx: UseCaseContext) {
  const session = await ctx.uow.inbound.findActiveSessionByUser(ctx.actor.id);
  return {
    active: Boolean(session),
    session: session ? toSessionView(session) : null,
  };
}

export async function listReceipts(ctx: UseCaseContext, input?: { limit?: number }) {
  const receipts = await ctx.uow.inbound.listReceipts({ limit: input?.limit ?? 100 });
  return { items: receipts.map(toReceiptView) };
}
