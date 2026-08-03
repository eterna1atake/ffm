import { FefoEligibility } from "../../../domain/inventory/services/FefoEligibility";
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
 * Expiry dashboard: what is already dead, what dies this fortnight, and what is
 * blocked from picking for some other reason.
 */
export async function getExpiryDashboard(ctx: UseCaseContext) {
  const now = ctx.clock.now();
  const candidates = await ctx.uow.stockReader.findPickCandidates({ now });
  const eligibility = new FefoEligibility(ctx.calendar);

  const rows = candidates.map((lot) => ({
    lotId: lot.lotId,
    lotNumber: lot.lotNumber,
    materialSku: lot.materialSku,
    materialName: lot.materialName,
    containerCode: lot.containerCode,
    qrZoneCode: lot.qrZoneCode,
    onHandUnits: lot.onHand.value,
    reservedUnits: lot.reserved.value,
    status: lot.status,
    qcStatus: lot.qcStatus,
    effectiveExpiry: lot.effectiveExpiry.toISOString(),
    expiryState: ctx.calendar.state(lot.effectiveExpiry, now),
    daysUntilExpiry: ctx.calendar.daysUntil(lot.effectiveExpiry, now),
    ineligibleReason: eligibility.reasonFor(lot, now),
  }));

  return {
    generatedAt: now.toISOString(),
    expired: rows.filter((row) => row.expiryState === "EXPIRED"),
    expiringToday: rows.filter((row) => row.expiryState === "EXPIRING_TODAY"),
    expiringSoon: rows.filter((row) => row.expiryState === "EXPIRING_SOON"),
    blocked: rows.filter((row) => row.ineligibleReason !== null && row.expiryState === "NORMAL"),
    totals: {
      lots: rows.length,
      expiredUnits: rows
        .filter((row) => row.expiryState === "EXPIRED")
        .reduce((sum, row) => sum + row.onHandUnits, 0),
      expiringSoonUnits: rows
        .filter((row) => row.expiryState === "EXPIRING_SOON" || row.expiryState === "EXPIRING_TODAY")
        .reduce((sum, row) => sum + row.onHandUnits, 0),
    },
  };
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
