import { FefoEligibility } from "../../../domain/inventory/services/FefoEligibility";
import { StockTransfer } from "../../../domain/transfer/entities/StockTransfer";
import { DomainError } from "../../../domain/shared/errors/DomainError";
import { LocationQr } from "../../../domain/shared/value-objects/LocationQr";
import { requireRole } from "../../../domain/shared/value-objects/Actor";
import { minutesFromNow, type UseCaseContext } from "../../shared/UseCaseContext";
import { toTransferListItemView, toTransferView } from "../dto";

const TRANSFER_ROLES = ["WAREHOUSE_OPERATOR"] as const;

async function loadForWrite(ctx: UseCaseContext, transferId: string) {
  const transfer = await ctx.uow.transfers.findById(transferId, { lock: true });
  if (!transfer) throw new DomainError("TRANSFER_NOT_FOUND", undefined, { transferId });
  return transfer;
}

async function reload(ctx: UseCaseContext, transferId: string) {
  const transfer = await ctx.uow.transfers.findById(transferId);
  if (!transfer) throw new DomainError("TRANSFER_NOT_FOUND", undefined, { transferId });
  return toTransferView(transfer, ctx.calendar, ctx.clock.now());
}

export async function listTransfers(ctx: UseCaseContext, input?: { status?: string[]; limit?: number }) {
  const items = await ctx.uow.transfers.list(input);
  return { items: items.map(toTransferListItemView) };
}

export async function getTransfer(ctx: UseCaseContext, input: { transferId: string }) {
  return reload(ctx, input.transferId);
}

export async function createTransfer(
  ctx: UseCaseContext,
  input: {
    materialId: string;
    quantityUnits: number;
    reasonCode?: string | null;
    note?: string | null;
    idempotencyKey: string;
  },
) {
  requireRole(ctx.actor, TRANSFER_ROLES);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const claim = await ctx.uow.idempotency.begin<{ transfer: Awaited<ReturnType<typeof reload>> }>({
    scope: "transfer.create",
    key: input.idempotencyKey,
    payload: {
      materialId: input.materialId,
      quantityUnits: input.quantityUnits,
      reasonCode: input.reasonCode ?? null,
    },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return { ...claim.response, replayed: true };

  const material = await ctx.uow.materials.findById(input.materialId);
  if (!material) throw new DomainError("MATERIAL_NOT_FOUND", undefined, { materialId: input.materialId });

  const transfer = StockTransfer.create({
    id: ctx.ids.next(),
    transferNumber: ctx.ids.documentNumber("TRF", ctx.clock.now()),
    materialId: material.id,
    materialSku: material.sku,
    materialName: material.name,
    displayUnit: material.displayUnit,
    quantityUnits: input.quantityUnits,
    reasonCode: input.reasonCode,
    note: input.note,
    createdBy: ctx.actor.id,
  });

  await ctx.uow.transfers.create(transfer, { idempotencyKey: input.idempotencyKey });
  await ctx.uow.audit.record({
    action: "TRANSFER_CREATED",
    entity: "StockTransfer",
    entityId: transfer.id,
    actor: ctx.actor,
    details: { transferNumber: transfer.transferNumber, materialId: material.id, quantityUnits: input.quantityUnits },
  });

  const result = { transfer: await reload(ctx, transfer.id) };
  await ctx.uow.idempotency.complete({
    scope: "transfer.create",
    key: input.idempotencyKey,
    response: result,
    resourceId: transfer.id,
  });
  return { ...result, replayed: false };
}

/** Step 1: stand in front of the source zone and scan it. Returns the pickable lots there. */
export async function scanTransferSource(ctx: UseCaseContext, input: { transferId: string; qrValue: string }) {
  requireRole(ctx.actor, TRANSFER_ROLES);

  const transfer = await loadForWrite(ctx, input.transferId);
  const expectedVersion = transfer.version;
  const scanned = LocationQr.parse(input.qrValue);
  const location = await ctx.uow.locations.resolveQr(scanned);

  transfer.verifySource({
    endpoint: {
      zoneId: location.zoneId,
      zoneNumber: location.zoneNumber,
      qrZoneCode: location.qrZoneCode,
      containerId: location.containerId,
      containerCode: location.containerCode,
    },
    scanned,
    zoneMaterialId: location.materialId,
  });
  await ctx.uow.transfers.save(transfer, expectedVersion);
  await ctx.uow.scanJournal.record({
    userId: ctx.actor.id,
    context: "TRANSFER_SCAN_SOURCE",
    qrValue: scanned.payload,
    scanResult: "SUCCESS",
    scannedLocation: scanned.payload,
  });

  return {
    transfer: await reload(ctx, transfer.id),
    lots: await candidateLots(ctx, location.zoneId, transfer.quantityUnits),
  };
}

/** Available lots in the scanned zone, FEFO first, flagged if too small for the move. */
async function candidateLots(ctx: UseCaseContext, zoneId: string, quantityUnits: number) {
  const now = ctx.clock.now();
  const lines = await ctx.uow.stockReader.findPickCandidates({ zoneId, now });
  const eligibility = new FefoEligibility(ctx.calendar);
  return lines.sort(FefoEligibility.compare).map((line) => ({
    stockLineId: line.stockLineId,
    lotId: line.lotId,
    lotNumber: line.lotNumber,
    onHandUnits: line.onHand.value,
    reservedUnits: line.reserved.value,
    availableUnits: line.available.value,
    status: line.status,
    qcStatus: line.qcStatus,
    expiryAt: line.effectiveExpiry.toISOString(),
    expiryState: ctx.calendar.state(line.effectiveExpiry, now),
    fefoEligible: eligibility.isEligible(line, now),
    sufficient: line.available.value >= quantityUnits,
  }));
}

export async function selectTransferLot(
  ctx: UseCaseContext,
  input: { transferId: string; stockLineId: string },
) {
  requireRole(ctx.actor, TRANSFER_ROLES);

  const transfer = await loadForWrite(ctx, input.transferId);
  const expectedVersion = transfer.version;
  const line = await ctx.uow.stockReader.findStockLineById(input.stockLineId);
  if (!line) throw new DomainError("LOT_NOT_FOUND", undefined, { stockLineId: input.stockLineId });

  transfer.selectLot({
    stockLineId: line.stockLineId,
    lotId: line.lotId,
    lotNumber: line.lotNumber,
    zoneId: line.zoneId,
    availableUnits: line.available.value,
  });
  await ctx.uow.transfers.save(transfer, expectedVersion);
  return reload(ctx, transfer.id);
}

/** Step 2: scan the destination. Capacity is validated against live numbers. */
export async function scanTransferDestination(
  ctx: UseCaseContext,
  input: { transferId: string; qrValue: string },
) {
  requireRole(ctx.actor, TRANSFER_ROLES);

  const transfer = await loadForWrite(ctx, input.transferId);
  const expectedVersion = transfer.version;
  const scanned = LocationQr.parse(input.qrValue);
  const location = await ctx.uow.locations.resolveQr(scanned);
  const capacity = await ctx.uow.locations.capacityOf(location.zoneId, { now: ctx.clock.now() });

  transfer.verifyDestination({
    endpoint: {
      zoneId: location.zoneId,
      zoneNumber: location.zoneNumber,
      qrZoneCode: location.qrZoneCode,
      containerId: location.containerId,
      containerCode: location.containerCode,
    },
    scanned,
    capacity,
  });
  await ctx.uow.transfers.save(transfer, expectedVersion);
  await ctx.uow.scanJournal.record({
    userId: ctx.actor.id,
    context: "TRANSFER_SCAN_DESTINATION",
    qrValue: scanned.payload,
    scanResult: "SUCCESS",
    scannedLocation: scanned.payload,
  });

  return reload(ctx, transfer.id);
}

/**
 * Takes both holds at once and starts the clock:
 *   SOURCE_QUANTITY      — keeps FEFO and other transfers off these units
 *   DESTINATION_CAPACITY — keeps inbound and other transfers out of the space
 * Both are folded into the stock reader and the capacity reader respectively, so
 * no other code path needs to know transfers exist.
 */
export async function reserveTransfer(ctx: UseCaseContext, input: { transferId: string }) {
  requireRole(ctx.actor, TRANSFER_ROLES);

  const transfer = await loadForWrite(ctx, input.transferId);
  const expectedVersion = transfer.version;
  const now = ctx.clock.now();
  const route = transfer.confirmedRoute();

  const line = await ctx.uow.stockReader.findStockLineById(route.stockLineId, { lock: true });
  if (!line) throw new DomainError("LOT_NOT_FOUND", undefined, { stockLineId: route.stockLineId });
  if (line.available.value < transfer.quantityUnits) {
    throw new DomainError(
      "INSUFFICIENT_STOCK",
      `Only ${line.available.value} ${transfer.displayUnit} are available in this lot.`,
      { requestedUnits: transfer.quantityUnits, availableUnits: line.available.value },
    );
  }

  const capacity = await ctx.uow.locations.capacityOf(route.destinationZoneId, { now });
  capacity.assertReceivable(transfer.quantityUnits);

  const expiresAt = minutesFromNow(now, ctx.config.transferReservationTtlMinutes);
  await ctx.uow.transfers.putReservation({
    transferId: transfer.id,
    type: "SOURCE_QUANTITY",
    zoneId: route.sourceZoneId,
    stockLineId: route.stockLineId,
    quantityUnits: transfer.quantityUnits,
    expiresAt,
  });
  await ctx.uow.transfers.putReservation({
    transferId: transfer.id,
    type: "DESTINATION_CAPACITY",
    zoneId: route.destinationZoneId,
    quantityUnits: transfer.quantityUnits,
    expiresAt,
  });

  transfer.markReserved(expiresAt);
  await ctx.uow.transfers.save(transfer, expectedVersion);
  await ctx.uow.audit.record({
    action: "TRANSFER_RESERVED",
    entity: "StockTransfer",
    entityId: transfer.id,
    actor: ctx.actor,
    details: { ...route, quantityUnits: transfer.quantityUnits, expiresAt: expiresAt.toISOString() },
  });

  return reload(ctx, transfer.id);
}

export async function verifyTransferLot(ctx: UseCaseContext, input: { transferId: string; lotNumber: string }) {
  requireRole(ctx.actor, TRANSFER_ROLES);

  const transfer = await loadForWrite(ctx, input.transferId);
  const expectedVersion = transfer.version;
  transfer.assertReservationValid(ctx.clock.now());
  transfer.verifyLot(input.lotNumber);
  await ctx.uow.transfers.save(transfer, expectedVersion);
  return reload(ctx, transfer.id);
}

/**
 * The physical move, in one transaction: units leave the source line, arrive on the
 * destination line, and two ledger rows record both halves. The reservations are
 * marked CONSUMED rather than released so the audit shows they were used.
 */
export async function confirmTransfer(
  ctx: UseCaseContext,
  input: { transferId: string; idempotencyKey: string },
) {
  requireRole(ctx.actor, TRANSFER_ROLES);
  if (!input.idempotencyKey?.trim()) throw new DomainError("IDEMPOTENCY_KEY_REQUIRED");

  const claim = await ctx.uow.idempotency.begin<{ transfer: Awaited<ReturnType<typeof reload>> }>({
    scope: "transfer.confirm",
    key: input.idempotencyKey,
    payload: { transferId: input.transferId },
    actorId: ctx.actor.id,
  });
  if (claim.outcome === "REPLAY") return { ...claim.response, replayed: true };

  const transfer = await loadForWrite(ctx, input.transferId);
  const expectedVersion = transfer.version;
  const now = ctx.clock.now();
  const route = transfer.confirmedRoute();

  const line = await ctx.uow.stockReader.findStockLineById(route.stockLineId, { lock: true });
  if (!line) throw new DomainError("LOT_NOT_FOUND", undefined, { stockLineId: route.stockLineId });

  const capacity = await ctx.uow.locations.capacityOf(route.destinationZoneId, { now });
  // Our own DESTINATION_CAPACITY hold is included in `capacity.reserved`, so the
  // check uses the raw space rather than the post-hold remainder.
  const spaceWithoutOwnHold = capacity.capacity.value - capacity.current.value;
  if (transfer.quantityUnits > spaceWithoutOwnHold) {
    throw new DomainError("ZONE_CAPACITY_EXCEEDED", "The destination zone no longer has room for this transfer.", {
      zoneId: route.destinationZoneId,
      requestedUnits: transfer.quantityUnits,
      remainingUnits: Math.max(spaceWithoutOwnHold, 0),
    });
  }

  transfer.complete({ actorId: ctx.actor.id, now });

  const removed = await ctx.uow.stockWriter.writeOff({
    stockLineId: route.stockLineId,
    expectedVersion: line.version,
    quantityUnits: transfer.quantityUnits,
  });
  await ctx.uow.ledger.append({
    transactionType: "TRANSFER",
    materialId: transfer.materialId,
    lotId: route.lotId,
    containerId: route.sourceContainerId,
    sourceZoneId: route.sourceZoneId,
    destinationZoneId: route.destinationZoneId,
    quantityUnits: transfer.quantityUnits,
    quantityBefore: removed.quantityBefore,
    quantityAfter: removed.quantityAfter,
    referenceType: "STOCK_TRANSFER_OUT",
    referenceId: transfer.id,
    reason: transfer.snapshot().reasonCode,
    performedBy: ctx.actor.id,
    idempotencyKey: `transfer-out-${transfer.id}`,
  });

  const added = await ctx.uow.stockWriter.receive({
    lotId: route.lotId,
    zoneId: route.destinationZoneId,
    quantityUnits: transfer.quantityUnits,
  });
  await ctx.uow.ledger.append({
    transactionType: "TRANSFER",
    materialId: transfer.materialId,
    lotId: route.lotId,
    containerId: route.destinationContainerId,
    sourceZoneId: route.sourceZoneId,
    destinationZoneId: route.destinationZoneId,
    quantityUnits: transfer.quantityUnits,
    quantityBefore: added.quantityBefore,
    quantityAfter: added.quantityAfter,
    referenceType: "STOCK_TRANSFER_IN",
    referenceId: transfer.id,
    reason: transfer.snapshot().reasonCode,
    performedBy: ctx.actor.id,
    idempotencyKey: `transfer-in-${transfer.id}`,
  });

  await ctx.uow.transfers.closeReservations({ transferId: transfer.id, status: "CONSUMED" });
  await ctx.uow.transfers.save(transfer, expectedVersion);
  await ctx.uow.audit.record({
    action: "TRANSFER_CONFIRMED",
    entity: "StockTransfer",
    entityId: transfer.id,
    actor: ctx.actor,
    details: { ...route, quantityUnits: transfer.quantityUnits },
  });

  const result = { transfer: await reload(ctx, transfer.id) };
  await ctx.uow.idempotency.complete({
    scope: "transfer.confirm",
    key: input.idempotencyKey,
    response: result,
    resourceId: transfer.id,
  });
  return { ...result, replayed: false };
}

export async function cancelTransfer(ctx: UseCaseContext, input: { transferId: string; reason?: string }) {
  requireRole(ctx.actor, TRANSFER_ROLES);

  const transfer = await loadForWrite(ctx, input.transferId);
  if (transfer.status === "CANCELLED") return reload(ctx, transfer.id);

  const expectedVersion = transfer.version;
  transfer.cancel({ reason: input.reason });
  await ctx.uow.transfers.closeReservations({ transferId: transfer.id, status: "RELEASED" });
  await ctx.uow.transfers.save(transfer, expectedVersion);
  await ctx.uow.audit.record({
    action: "TRANSFER_CANCELLED",
    entity: "StockTransfer",
    entityId: transfer.id,
    actor: ctx.actor,
    details: { reason: input.reason ?? null },
  });

  return reload(ctx, transfer.id);
}
