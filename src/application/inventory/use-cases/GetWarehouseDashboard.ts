import { FefoEligibility } from "../../../domain/inventory/services/FefoEligibility";
import type { StockLot } from "../../../domain/inventory/entities/StockLot";
import type { UseCaseContext } from "../../shared/UseCaseContext";

/** Days of activity the dashboard trend covers. */
const TREND_DAYS = 14;

/**
 * Expiry horizon buckets. An ordered scale, so the screen renders it with one
 * ordinal ramp rather than four unrelated hues.
 */
const HORIZON = [
  { key: "EXPIRED", label: "Expired" },
  { key: "DAYS_0_7", label: "≤ 7 days" },
  { key: "DAYS_8_30", label: "8–30 days" },
  { key: "OVER_30", label: "> 30 days" },
] as const;

type HorizonKey = (typeof HORIZON)[number]["key"];

function horizonKeyFor(daysUntilExpiry: number): HorizonKey {
  if (daysUntilExpiry < 0) return "EXPIRED";
  if (daysUntilExpiry <= 7) return "DAYS_0_7";
  if (daysUntilExpiry <= 30) return "DAYS_8_30";
  return "OVER_30";
}

/**
 * Everything the dashboard's charts need, from one stock read and one ledger read.
 *
 * The three shapes answer three different questions, which is why they are
 * separate series rather than one table: where the stock sits and how much of it
 * is usable, how close the stock is to expiring, and what the floor has been
 * doing lately.
 */
export async function getWarehouseDashboard(ctx: UseCaseContext) {
  const now = ctx.clock.now();
  const eligibility = new FefoEligibility(ctx.calendar);
  const materials = await ctx.uow.materials.listActive();
  const lines = await ctx.uow.stockReader.findPickCandidates({ now });

  const stockByContainer = materials
    .filter((material) => material.containerId)
    .map((material) => {
      const owned = lines.filter((line) => line.containerId === material.containerId);
      const split = splitByDisposition(owned, eligibility, ctx, now);
      return {
        containerCode: material.containerCode!,
        materialName: material.name,
        materialSku: material.sku,
        displayUnit: material.displayUnit,
        ...split,
        onHandUnits: split.pickableUnits + split.onHoldUnits + split.expiredUnits,
      };
    })
    .sort((a, b) => b.onHandUnits - a.onHandUnits || a.containerCode.localeCompare(b.containerCode));

  // Bucketed per lot, not per stock line: a lot split across two zones has one
  // shelf life, and counting it twice would overstate the risk.
  const perLot = new Map<string, { units: number; days: number }>();
  for (const line of lines) {
    const entry = perLot.get(line.lotId);
    const days = ctx.calendar.daysUntil(line.effectiveExpiry, now);
    if (entry) entry.units += line.onHand.value;
    else perLot.set(line.lotId, { units: line.onHand.value, days });
  }

  const expiryHorizon = HORIZON.map((bucket) => {
    const lots = [...perLot.values()].filter((lot) => horizonKeyFor(lot.days) === bucket.key);
    return {
      key: bucket.key,
      label: bucket.label,
      lots: lots.length,
      units: lots.reduce((sum, lot) => sum + lot.units, 0),
    };
  });

  return {
    stockByContainer,
    expiryHorizon,
    activity: await activityTrend(ctx, now),
    totals: {
      onHandUnits: stockByContainer.reduce((sum, row) => sum + row.onHandUnits, 0),
      pickableUnits: stockByContainer.reduce((sum, row) => sum + row.pickableUnits, 0),
      onHoldUnits: stockByContainer.reduce((sum, row) => sum + row.onHoldUnits, 0),
      expiredUnits: stockByContainer.reduce((sum, row) => sum + row.expiredUnits, 0),
    },
  };
}

/**
 * Splits a container's units into three mutually exclusive states that sum to
 * on-hand, so a stacked bar of them is the whole balance and nothing is implied
 * twice:
 *
 *   pickable — FEFO eligible and free to allocate right now
 *   on hold  — reserved for a pick/transfer, or not eligible (QC, blocked zone)
 *   expired  — past its effective expiry, whatever its stored status says
 */
function splitByDisposition(
  lines: StockLot[],
  eligibility: FefoEligibility,
  ctx: UseCaseContext,
  now: Date,
) {
  let pickableUnits = 0;
  let onHoldUnits = 0;
  let expiredUnits = 0;

  for (const line of lines) {
    if (ctx.calendar.isExpired(line.effectiveExpiry, now)) {
      expiredUnits += line.onHand.value;
      continue;
    }
    if (eligibility.reasonFor(line, now) === null) {
      pickableUnits += line.available.value;
      onHoldUnits += line.reserved.value;
    } else {
      onHoldUnits += line.onHand.value;
    }
  }

  return { pickableUnits, onHoldUnits, expiredUnits };
}

/** One row per warehouse day, zeros included — a trend line needs unbroken days. */
async function activityTrend(ctx: UseCaseContext, now: Date) {
  const from = new Date(now.getTime() - (TREND_DAYS - 1) * 86_400_000);
  const rows = await ctx.uow.ledger.listSince({ from, types: ["RECEIPT", "ISSUE", "REMOVAL"] });

  const days = new Map<string, { date: string; received: number; issued: number; removed: number }>();
  for (let index = 0; index < TREND_DAYS; index += 1) {
    const day = new Date(from.getTime() + index * 86_400_000);
    const key = ctx.calendar.dateKey(day);
    days.set(key, { date: key, received: 0, issued: 0, removed: 0 });
  }

  for (const row of rows) {
    const bucket = days.get(ctx.calendar.dateKey(row.performedAt));
    if (!bucket) continue;
    if (row.transactionType === "RECEIPT") bucket.received += row.quantityUnits;
    else if (row.transactionType === "ISSUE") bucket.issued += row.quantityUnits;
    else bucket.removed += row.quantityUnits;
  }

  return [...days.values()];
}
