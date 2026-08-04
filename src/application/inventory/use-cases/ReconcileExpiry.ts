import type { UseCaseContext } from "../../shared/UseCaseContext";

/**
 * Scheduled reconciliation. Lots whose warehouse day has passed are flipped to
 * EXPIRED so they disappear from FEFO for good — the expiry predicate already
 * excludes them, but persisting the status is what makes them show up on the
 * disposal worklist and in reports.
 */
export async function reconcileExpiredStock(ctx: UseCaseContext) {
  const now = ctx.clock.now();
  const candidates = await ctx.uow.stockReader.findPickCandidates({ now });
  const expired: { lotId: string; lotNumber: string; daysExpired: number }[] = [];
  const seen = new Set<string>();

  for (const lot of candidates) {
    if (seen.has(lot.lotId)) continue;
    if (lot.status === "EXPIRED" || lot.status === "DISPOSED" || lot.status === "RETURNED") continue;
    if (!ctx.calendar.isExpired(lot.effectiveExpiry, now)) continue;

    seen.add(lot.lotId);
    await ctx.uow.stockWriter.setLotStatus({ lotId: lot.lotId, status: "EXPIRED" });
    expired.push({
      lotId: lot.lotId,
      lotNumber: lot.lotNumber,
      daysExpired: ctx.calendar.daysExpired(lot.effectiveExpiry, now),
    });
  }

  if (expired.length) {
    await ctx.uow.audit.record({
      action: "EXPIRY_RECONCILED",
      entity: "Lot",
      entityId: expired.map((lot) => lot.lotId).join(","),
      actor: ctx.actor,
      details: { expired },
    });
  }

  return { checkedLots: seen.size, expired };
}

/**
 * Releases holds whose window has closed:
 *   - receiving sessions abandoned mid-entry
 *   - transfers reserved but never confirmed
 * Without this, capacity and stock stay invisibly locked until someone notices.
 */
export async function releaseExpiredReservations(ctx: UseCaseContext) {
  const now = ctx.clock.now();

  const staleTransfers = await ctx.uow.transfers.findExpiredReservations({ now });
  for (const props of staleTransfers) {
    const transfer = await ctx.uow.transfers.findById(props.id, { lock: true });
    if (!transfer) continue;
    const expectedVersion = transfer.version;
    transfer.expireReservation();
    await ctx.uow.transfers.closeReservations({ transferId: transfer.id, status: "EXPIRED" });
    await ctx.uow.transfers.save(transfer, expectedVersion);
    await ctx.uow.audit.record({
      action: "TRANSFER_RESERVATION_EXPIRED",
      entity: "StockTransfer",
      entityId: transfer.id,
      actor: ctx.actor,
      details: { transferNumber: transfer.transferNumber },
    });
  }

  const staleSessions = await ctx.uow.inbound.expireStaleSessions({ now });

  return {
    transfersExpired: staleTransfers.length,
    receivingSessionsExpired: staleSessions.length,
    sessions: staleSessions,
  };
}
