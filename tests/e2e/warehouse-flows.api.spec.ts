import { expect, test } from "@playwright/test";
import {
  attempt,
  executePick,
  freeZone,
  futureExpiry,
  get,
  key,
  passQc,
  patch,
  post,
  qr,
  receiveLot,
  uniqueLot,
} from "./helpers/warehouse";

test.describe("critical warehouse flows", () => {
  test("receiving → QC pass → FEFO pick → complete", async ({ request }) => {
    const lot = uniqueLot("E2E-COCOA");
    const received = await receiveLot(request, {
      sku: "COCOA-POWDER",
      container: "CNT-01",
      lotNumber: lot,
      units: 12,
      expiryAt: futureExpiry(),
    });

    // Before QC passes, the lot must not be pickable.
    const beforeQc = await get<{ items: { lotNumber: string; fefoEligible: boolean }[] }>(
      request,
      "/api/stock?materialId=cocoa",
    );
    expect(beforeQc.items.find((item) => item.lotNumber === lot)?.fefoEligible).toBe(false);

    await passQc(request, received.qualityOrder.id);

    const afterQc = await get<{ items: { lotNumber: string; fefoEligible: boolean }[] }>(
      request,
      "/api/stock?materialId=cocoa",
    );
    expect(afterQc.items.find((item) => item.lotNumber === lot)?.fefoEligible).toBe(true);

    const created = await post<{ pick: { id: string; status: string; allocations: unknown[] } }>(
      request,
      "/api/picks",
      { body: { materialId: "cocoa", requestedUnits: 12 }, idempotencyKey: key("e2e-pick") },
    );
    expect(created.pick.status).toBe("PLANNED");

    const finished = await executePick(request, created.pick.id);
    expect(finished.status).toBe("COMPLETED");
    expect(finished.pickedUnits).toBe(12);
    expect(finished.shortageUnits).toBe(0);
  });

  test("FEFO takes the earliest expiry first", async ({ request }) => {
    const later = uniqueLot("E2E-LATE");
    const sooner = uniqueLot("E2E-SOON");

    const first = await receiveLot(request, {
      sku: "ICE-CREAM-STABILIZER",
      container: "CNT-05",
      lotNumber: later,
      units: 5,
      expiryAt: futureExpiry(400),
    });
    const second = await receiveLot(request, {
      sku: "ICE-CREAM-STABILIZER",
      container: "CNT-05",
      lotNumber: sooner,
      units: 5,
      expiryAt: futureExpiry(200),
    });
    await passQc(request, first.qualityOrder.id);
    await passQc(request, second.qualityOrder.id);

    // Ask for everything available so both test lots are certain to be in the plan,
    // then assert their order relative to each other — other stock may sit between
    // them and that is exactly what FEFO is supposed to do.
    const materials = await get<{ items: { id: string; availableUnits: number }[] }>(request, "/api/picks/materials");
    const available = materials.items.find((item) => item.id === "stabilizer")!.availableUnits;

    const created = await post<{ pick: { id: string; allocations: { lotNumber: string }[] } }>(request, "/api/picks", {
      body: { materialId: "stabilizer", requestedUnits: available },
      idempotencyKey: key("e2e-fefo"),
    });

    const plan = created.pick.allocations.map((line) => line.lotNumber);
    expect(plan).toContain(sooner);
    expect(plan).toContain(later);
    expect(plan.indexOf(sooner)).toBeLessThan(plan.indexOf(later));

    await post(request, `/api/picks/${created.pick.id}/cancel`, { body: { reason: "e2e cleanup" } });
  });

  test("pick execution rejects the wrong zone, the wrong lot and out-of-sequence work", async ({ request }) => {
    const lotA = uniqueLot("E2E-SEQ-A");
    const lotB = uniqueLot("E2E-SEQ-B");
    const a = await receiveLot(request, {
      sku: "VEGETABLE-FAT",
      container: "CNT-03",
      lotNumber: lotA,
      units: 4,
      expiryAt: futureExpiry(150),
    });
    const b = await receiveLot(request, {
      sku: "VEGETABLE-FAT",
      container: "CNT-03",
      lotNumber: lotB,
      units: 4,
      expiryAt: futureExpiry(300),
    });
    await passQc(request, a.qualityOrder.id);
    await passQc(request, b.qualityOrder.id);

    const materials = await get<{ items: { id: string; availableUnits: number }[] }>(request, "/api/picks/materials");
    const available = materials.items.find((item) => item.id === "vegetable-fat")!.availableUnits;
    const created = await post<{ pick: { id: string; allocations: { id: string; lotNumber: string }[] } }>(
      request,
      "/api/picks",
      { body: { materialId: "vegetable-fat", requestedUnits: available }, idempotencyKey: key("e2e-guard") },
    );
    const pickId = created.pick.id;
    expect(created.pick.allocations.length).toBeGreaterThan(1);
    const [firstLine, secondLine] = created.pick.allocations;

    // Cannot start before reserving.
    expect((await attempt(request, "post", `/api/picks/${pickId}/start`, { body: {} })).status).toBe(409);
    await post(request, `/api/picks/${pickId}/reserve`, { body: {} });
    await post(request, `/api/picks/${pickId}/start`, { body: {} });

    // Out of FEFO sequence.
    const outOfOrder = await attempt(request, "post", `/api/picks/${pickId}/allocations/${secondLine.id}/verify-location`, {
      body: { qrValue: qr("VEGETABLE-FAT", "CNT-03", "A") },
    });
    expect(outOfOrder.status).toBe(409);
    expect(outOfOrder.body.error.code).toBe("FEFO_SEQUENCE_ERROR");

    // Wrong zone for the current line — deliberately a different container.
    const wrongZone = await attempt(request, "post", `/api/picks/${pickId}/allocations/${firstLine.id}/verify-location`, {
      body: { qrValue: qr("COCOA-POWDER", "CNT-01", "A") },
    });
    expect(wrongZone.status).toBe(409);
    expect(wrongZone.body.error.code).toBe("WRONG_LOCATION");

    // Lot before zone.
    const lotFirst = await attempt(request, "post", `/api/picks/${pickId}/allocations/${firstLine.id}/verify-lot`, {
      body: { lotNumber: firstLine.lotNumber },
    });
    expect(lotFirst.body.error.code).toBe("ZONE_VERIFICATION_REQUIRED");

    const current = await get<{ allocations: { id: string; containerCode: string; qrZoneCode: string }[] }>(
      request,
      `/api/picks/${pickId}`,
    );
    const currentLine = current.allocations.find((line) => line.id === firstLine.id)!;
    await post(request, `/api/picks/${pickId}/allocations/${firstLine.id}/verify-location`, {
      body: { qrValue: qr("VEGETABLE-FAT", currentLine.containerCode, currentLine.qrZoneCode.replace(/^Z/, "")) },
    });

    // Wrong lot number.
    const wrongLot = await attempt(request, "post", `/api/picks/${pickId}/allocations/${firstLine.id}/verify-lot`, {
      body: { lotNumber: "NOT-THE-LOT" },
    });
    expect(wrongLot.body.error.code).toBe("WRONG_LOT");

    await post(request, `/api/picks/${pickId}/allocations/${firstLine.id}/verify-lot`, {
      body: { lotNumber: firstLine.lotNumber },
    });

    // Over-pick.
    const overPick = await attempt(request, "post", `/api/picks/${pickId}/allocations/${firstLine.id}/confirm`, {
      body: { actualUnits: 99 },
      idempotencyKey: key("e2e-over"),
    });
    expect(overPick.body.error.code).toBe("OVER_PICK");

    await post(request, `/api/picks/${pickId}/cancel`, { body: { reason: "e2e cleanup" } });
  });

  test("requesting more than is FEFO ready returns INSUFFICIENT_STOCK", async ({ request }) => {
    const result = await attempt(request, "post", "/api/picks", {
      body: { materialId: "cocoa", requestedUnits: 999_999 },
      idempotencyKey: key("e2e-short"),
    });
    expect(result.status).toBe(409);
    expect(result.body.error.code).toBe("INSUFFICIENT_STOCK");
  });

  test("receiving beyond zone capacity returns ZONE_CAPACITY_EXCEEDED", async ({ request }) => {
    const zone = await freeZone(request, { sku: "COCOA-POWDER", container: "CNT-01", units: 1 });
    const session = await post<{ id: string; location: { remainingUnits: number } }>(request, "/api/inbound/receipts", {
      role: "receiver",
      body: { qrValue: qr("COCOA-POWDER", "CNT-01", zone) },
    });
    const tooMany = await attempt(request, "patch", `/api/inbound/receipts/${session.id}`, {
      role: "receiver",
      body: { quantityUnits: session.location.remainingUnits + 100 },
    });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error.code).toBe("ZONE_CAPACITY_EXCEEDED");
    await post(request, `/api/inbound/receipts/${session.id}/cancel`, { role: "receiver", body: {} });
  });

  test("confirming a receipt twice with one key returns the original receipt", async ({ request }) => {
    const lot = uniqueLot("E2E-IDEM");
    const zone = await freeZone(request, { sku: "REFINED-SUGAR", container: "CNT-04", units: 3 });
    const session = await post<{ id: string }>(request, "/api/inbound/receipts", {
      role: "receiver",
      body: { qrValue: qr("REFINED-SUGAR", "CNT-04", zone) },
    });
    await patch(request, `/api/inbound/receipts/${session.id}`, {
      role: "receiver",
      body: {
        supplierName: "E2E",
        supplierLotNumber: lot,
        expiryAt: futureExpiry(),
        quantityUnits: 3,
      },
    });
    await post(request, `/api/inbound/receipts/${session.id}/validate`, { role: "receiver", body: {} });

    const idempotencyKey = key("e2e-replay");
    const first = await post<{ receipt: { id: string }; replayed: boolean }>(
      request,
      `/api/inbound/receipts/${session.id}/confirm`,
      { role: "receiver", body: {}, idempotencyKey },
    );
    const second = await post<{ receipt: { id: string }; replayed: boolean }>(
      request,
      `/api/inbound/receipts/${session.id}/confirm`,
      { role: "receiver", body: {}, idempotencyKey },
    );

    expect(second.replayed).toBe(true);
    expect(second.receipt.id).toBe(first.receipt.id);

    // Same key, different payload is a client bug, not a replay.
    const conflict = await attempt(request, "post", `/api/inbound/receipts/${session.id}/confirm`, {
      role: "receiver",
      body: { supplierId: "SOMETHING-ELSE" },
      idempotencyKey,
    });
    expect(conflict.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });

  test("stock transfer moves units and balances the ledger", async ({ request }) => {
    const lot = uniqueLot("E2E-TRF");
    const sourceZone = await freeZone(request, { sku: "WHOLE-MILK-POWDER", container: "CNT-02", units: 8 });
    const received = await receiveLot(request, {
      sku: "WHOLE-MILK-POWDER",
      container: "CNT-02",
      zone: sourceZone,
      lotNumber: lot,
      units: 8,
      expiryAt: futureExpiry(),
    });
    await passQc(request, received.qualityOrder.id);
    const destinationZone = await freeZone(request, { sku: "WHOLE-MILK-POWDER", container: "CNT-02", units: 3 });
    expect(destinationZone).not.toBe(sourceZone);

    const created = await post<{ transfer: { id: string } }>(request, "/api/stock-transfers", {
      body: { materialId: "milk", quantityUnits: 3, reasonCode: "E2E" },
      idempotencyKey: key("e2e-trf"),
    });
    const id = created.transfer.id;

    // Cannot reserve before the route is scanned.
    expect((await attempt(request, "post", `/api/stock-transfers/${id}/reserve`, { body: {} })).status).toBe(409);

    const source = await post<{ lots: { stockLineId: string; lotNumber: string }[] }>(
      request,
      `/api/stock-transfers/${id}/scan-source`,
      { body: { qrValue: qr("WHOLE-MILK-POWDER", "CNT-02", sourceZone) } },
    );
    const line = source.lots.find((candidate) => candidate.lotNumber === lot)!;
    await post(request, `/api/stock-transfers/${id}/select-lot`, { body: { stockLineId: line.stockLineId } });
    await post(request, `/api/stock-transfers/${id}/scan-destination`, {
      body: { qrValue: qr("WHOLE-MILK-POWDER", "CNT-02", destinationZone) },
    });
    await post(request, `/api/stock-transfers/${id}/reserve`, { body: {} });

    const wrongLot = await attempt(request, "post", `/api/stock-transfers/${id}/verify-lot`, {
      body: { lotNumber: "WRONG" },
    });
    expect(wrongLot.body.error.code).toBe("WRONG_LOT");

    await post(request, `/api/stock-transfers/${id}/verify-lot`, { body: { lotNumber: lot } });
    const confirmed = await post<{ transfer: { status: string } }>(request, `/api/stock-transfers/${id}/confirm`, {
      body: {},
      idempotencyKey: key("e2e-trf-confirm"),
    });
    expect(confirmed.transfer.status).toBe("COMPLETED");

    const stock = await get<{ items: { lotNumber: string; qrZoneCode: string; onHandUnits: number }[] }>(
      request,
      "/api/stock?materialId=milk",
    );
    const moved = stock.items.filter((item) => item.lotNumber === lot);
    expect(moved.find((item) => item.qrZoneCode === `Z${sourceZone}`)?.onHandUnits).toBe(5);
    expect(moved.find((item) => item.qrZoneCode === `Z${destinationZone}`)?.onHandUnits).toBe(3);
  });

  test("production batch explodes its BOM and gains lot traceability", async ({ request }) => {
    const lot = uniqueLot("E2E-BATCH");
    const received = await receiveLot(request, {
      sku: "COCOA-POWDER",
      container: "CNT-01",
      lotNumber: lot,
      units: 10,
      expiryAt: futureExpiry(),
    });
    await passQc(request, received.qualityOrder.id);

    const batch = await post<{ batch: { id: string; bom: { requiredUnits: number }[] } }>(
      request,
      "/api/production/batches",
      {
        role: "supervisor",
        body: {
          productSku: `E2E-IC-${Date.now()}`,
          productName: "E2E Ice Cream",
          plannedUnits: 20,
          scheduledAt: futureExpiry(1),
          bom: [{ materialId: "cocoa", unitsPerProducedUnit: 0.25 }],
        },
        idempotencyKey: key("e2e-batch"),
      },
    );
    // 0.25 × 20 = 5 units, exactly.
    expect(batch.batch.bom[0].requiredUnits).toBe(5);

    const issued = await post<{ createdPicks: { pickOrderId: string }[] }>(
      request,
      `/api/production/batches/${batch.batch.id}/issue-materials`,
      { role: "supervisor", body: {} },
    );
    expect(issued.createdPicks).toHaveLength(1);

    const completed = await executePick(request, issued.createdPicks[0].pickOrderId);
    expect(completed.status).toBe("COMPLETED");

    const trace = await get<{
      materials: { issuedUnits: number; requiredUnits: number; lots: { lotNumber: string; pickedUnits: number }[] }[];
    }>(request, `/api/production/batches/${batch.batch.id}/traceability`, "supervisor");

    // FEFO decides which lots the batch consumed — possibly older stock than the lot
    // this test just received. What must hold is that the issued quantity is fully
    // accounted for, lot by lot.
    expect(trace.materials[0].issuedUnits).toBe(5);
    expect(trace.materials[0].lots.length).toBeGreaterThan(0);
    expect(trace.materials[0].lots.reduce((sum, item) => sum + item.pickedUnits, 0)).toBe(5);

    const done = await post<{ status: string }>(request, `/api/production/batches/${batch.batch.id}/complete`, {
      role: "supervisor",
      body: {},
    });
    expect(done.status).toBe("COMPLETED");
  });

  test("cycle count blocks the zone, needs approval and posts an adjustment", async ({ request }) => {
    const lot = uniqueLot("E2E-COUNT");
    const zone = await freeZone(request, { sku: "REFINED-SUGAR", container: "CNT-04", units: 6 });
    const received = await receiveLot(request, {
      sku: "REFINED-SUGAR",
      container: "CNT-04",
      zone,
      lotNumber: lot,
      units: 6,
      expiryAt: futureExpiry(),
    });
    await passQc(request, received.qualityOrder.id);

    const zoneId = `zone-cnt-04-${zone.toLowerCase()}`;
    const plan = await post<{ plan: { id: string } }>(request, "/api/cycle-count/plans", {
      role: "supervisor",
      body: {
        name: "E2E count",
        zoneIds: [zoneId],
        scheduledAt: futureExpiry(1),
        varianceThresholdUnits: 1,
      },
      idempotencyKey: key("e2e-count"),
    });
    const planId = plan.plan.id;

    // Blocking the zone must remove its stock from FEFO.
    const blocked = await get<{ items: { lotNumber: string; fefoEligible: boolean; ineligibleReason: string | null }[] }>(
      request,
      "/api/stock?materialId=sugar",
    );
    const row = blocked.items.find((item) => item.lotNumber === lot);
    expect(row?.fefoEligible).toBe(false);
    expect(row?.ineligibleReason).toBe("ZONE_BLOCKED");

    const started = await post<{ tasks: { id: string; lines: { lotId: string; lotNumber: string; systemUnits: number }[] }[] }>(
      request,
      `/api/cycle-count/plans/${planId}/start-zone`,
      { body: { qrValue: qr("REFINED-SUGAR", "CNT-04", zone) } },
    );
    const task = started.tasks[0];
    const counted = await post<{ status: string; pendingApprovals: { lineId: string }[] }>(
      request,
      `/api/cycle-count/plans/${planId}/tasks/${task.id}/count`,
      {
        body: {
          counts: task.lines.map((line) => ({
            lotId: line.lotId,
            countedUnits: line.lotNumber === lot ? line.systemUnits - 3 : line.systemUnits,
            note: line.lotNumber === lot ? "e2e shrink" : null,
          })),
        },
      },
    );
    expect(counted.status).toBe("REVIEW");
    expect(counted.pendingApprovals.length).toBeGreaterThan(0);

    // Posting without the supervisor signature is refused.
    const early = await attempt(request, "post", `/api/cycle-count/plans/${planId}/post`, {
      role: "supervisor",
      body: {},
      idempotencyKey: key("e2e-post-early"),
    });
    expect(early.status).toBe(403);

    for (const pending of counted.pendingApprovals) {
      await post(request, `/api/cycle-count/plans/${planId}/tasks/${task.id}/lines/${pending.lineId}/approve`, {
        role: "supervisor",
        body: {},
      });
    }

    const posted = await post<{ plan: { status: string }; adjustments: number }>(
      request,
      `/api/cycle-count/plans/${planId}/post`,
      { role: "supervisor", body: {}, idempotencyKey: key("e2e-post") },
    );
    expect(posted.plan.status).toBe("POSTED");
    expect(posted.adjustments).toBeGreaterThan(0);

    const after = await get<{ items: { lotNumber: string; onHandUnits: number; fefoEligible: boolean }[] }>(
      request,
      "/api/stock?materialId=sugar",
    );
    const adjusted = after.items.find((item) => item.lotNumber === lot);
    expect(adjusted?.onHandUnits).toBe(3);
    // Posting also unblocks the zone.
    expect(adjusted?.fefoEligible).toBe(true);
  });

  test("roles are enforced", async ({ request }) => {
    const asInspector = await attempt(request, "post", "/api/inbound/receipts", {
      role: "inspector",
      body: { qrValue: qr("COCOA-POWDER", "CNT-01", "A") },
    });
    expect(asInspector.status).toBe(403);

    const asOperator = await attempt(request, "post", "/api/production/batches", {
      role: "operator",
      body: {
        productSku: "X",
        productName: "X",
        plannedUnits: 1,
        scheduledAt: futureExpiry(1),
        bom: [{ materialId: "cocoa", unitsPerProducedUnit: 1 }],
      },
      idempotencyKey: key("e2e-role"),
    });
    expect(asOperator.status).toBe(403);
  });

  test("an unregistered QR label is rejected", async ({ request }) => {
    const bad = await attempt(request, "post", "/api/inbound/scan-location", {
      role: "receiver",
      body: { qrValue: "WMS|V1|LOCATION|COCOA-POWDER|CNT-09|ZA" },
    });
    expect(bad.status).toBe(404);
    expect(bad.body.error.code).toBe("LOCATION_QR_NOT_FOUND");

    const malformed = await attempt(request, "post", "/api/inbound/scan-location", {
      role: "receiver",
      body: { qrValue: "not-a-qr" },
    });
    expect(malformed.body.error.code).toBe("INVALID_QR");
  });

  test("cron endpoints require the shared secret", async ({ request }) => {
    const unauthorised = await request.post("/api/cron/reconcile-expiry");
    expect(unauthorised.status()).toBe(401);
  });
});
