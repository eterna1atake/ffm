import { expect, type APIRequestContext } from "@playwright/test";

export const ROLES = {
  receiver: { "x-ffm-actor-id": "receiver", "x-ffm-actor-role": "RECEIVER" },
  inspector: { "x-ffm-actor-id": "qc-inspector", "x-ffm-actor-role": "QC_INSPECTOR" },
  operator: { "x-ffm-actor-id": "operator", "x-ffm-actor-role": "WAREHOUSE_OPERATOR" },
  supervisor: { "x-ffm-actor-id": "supervisor", "x-ffm-actor-role": "SUPERVISOR" },
} as const;

export function key(prefix: string) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function qr(sku: string, container: string, zone: string) {
  return `WMS|V1|LOCATION|${sku}|${container}|Z${zone}`;
}

/** Lot numbers are unique per material, so tests must not collide with each other. */
export function uniqueLot(prefix: string) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}`;
}

type Role = keyof typeof ROLES;

async function call<T>(
  request: APIRequestContext,
  method: "get" | "post" | "patch" | "put",
  path: string,
  options: { role: Role; body?: unknown; idempotencyKey?: string } = { role: "operator" },
): Promise<T> {
  const headers: Record<string, string> = { ...ROLES[options.role] };
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  const response = await request[method](path, {
    headers,
    ...(options.body === undefined ? {} : { data: options.body }),
  });
  const text = await response.text();
  if (!response.ok()) {
    throw new Error(`${method.toUpperCase()} ${path} → ${response.status()} ${text}`);
  }
  return (text ? JSON.parse(text) : null) as T;
}

export const get = <T>(request: APIRequestContext, path: string, role: Role = "operator") =>
  call<T>(request, "get", path, { role });

export const post = <T>(
  request: APIRequestContext,
  path: string,
  options: { role?: Role; body?: unknown; idempotencyKey?: string } = {},
) => call<T>(request, "post", path, { role: options.role ?? "operator", ...options });

export const patch = <T>(
  request: APIRequestContext,
  path: string,
  options: { role?: Role; body?: unknown } = {},
) => call<T>(request, "patch", path, { role: options.role ?? "operator", ...options });

export const put = <T>(request: APIRequestContext, path: string, options: { role?: Role; body?: unknown } = {}) =>
  call<T>(request, "put", path, { role: options.role ?? "operator", ...options });

/** Raw call for negative assertions, where a non-2xx *is* the expectation. */
export async function attempt(
  request: APIRequestContext,
  method: "get" | "post" | "patch" | "put",
  path: string,
  options: { role?: Role; body?: unknown; idempotencyKey?: string } = {},
) {
  const headers: Record<string, string> = { ...ROLES[options.role ?? "operator"] };
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
  const response = await request[method](path, {
    headers,
    ...(options.body === undefined ? {} : { data: options.body }),
  });
  const text = await response.text();
  return { status: response.status(), body: text ? JSON.parse(text) : null };
}

type ContainerInventory = {
  zones: { zoneId: string; qrZoneCode: string; capacityUnits: number; onHandUnits: number; isBlocked: boolean }[];
};

/**
 * Picks a zone with room for `units`.
 *
 * The suite must not assume an empty warehouse: it runs against whatever stock is
 * already there, so it claims capacity instead of hard-coding a zone. Zones absent
 * from the inventory response hold nothing at all, hence the fallback scan.
 */
export async function freeZone(
  request: APIRequestContext,
  input: { sku: string; container: string; units: number },
) {
  const inventory = await get<ContainerInventory>(request, `/api/containers/${input.container}/inventory`);
  const used = new Map(inventory.zones.map((zone) => [zone.qrZoneCode, zone]));

  for (const letter of ["A", "B", "C", "D", "E", "F"]) {
    const zone = used.get(`Z${letter}`);
    if (!zone) return letter; // no stock recorded → completely free
    if (!zone.isBlocked && zone.capacityUnits - zone.onHandUnits >= input.units) return letter;
  }
  throw new Error(`No zone in ${input.container} has room for ${input.units} units.`);
}

/** Receives a lot end to end and returns the raised QC order id. */
export async function receiveLot(
  request: APIRequestContext,
  input: { sku: string; container: string; zone?: string; lotNumber: string; units: number; expiryAt: string },
) {
  const zone = input.zone ?? (await freeZone(request, { sku: input.sku, container: input.container, units: input.units }));
  const session = await post<{ id: string }>(request, "/api/inbound/receipts", {
    role: "receiver",
    body: { qrValue: qr(input.sku, input.container, zone) },
  });
  await patch(request, `/api/inbound/receipts/${session.id}`, {
    role: "receiver",
    body: {
      supplierName: "E2E Supplier",
      supplierLotNumber: input.lotNumber,
      expiryAt: input.expiryAt,
      quantityUnits: input.units,
    },
  });
  await post(request, `/api/inbound/receipts/${session.id}/validate`, { role: "receiver", body: {} });
  const confirmed = await post<{
    receipt: { id: string; status: string };
    qualityOrder: { id: string; qcNumber: string; status: string };
  }>(request, `/api/inbound/receipts/${session.id}/confirm`, {
    role: "receiver",
    body: {},
    idempotencyKey: key("e2e-receive"),
  });
  expect(confirmed.receipt.status).toBe("COMPLETED");
  expect(confirmed.qualityOrder.status).toBe("WAITING_FOR_QC");
  return confirmed;
}

type QcOrder = {
  order: {
    id: string;
    status: string;
    version: number;
    tests: { id: string; resultType: string }[];
    lot: { onHandUnits: number };
  };
};

function passingResults(tests: { id: string; resultType: string }[]) {
  return tests.map((test) => ({
    testDefinitionId: test.id,
    resultStatus: "PASS" as const,
    ...(test.resultType === "BOOLEAN" ? { booleanValue: true } : {}),
    ...(test.resultType === "NUMERIC" ? { numericValue: 300 } : {}),
    ...(test.resultType === "TEXT" ? { textValue: "ok" } : {}),
    ...(test.resultType === "CHOICE" ? { choiceValue: "PASS" } : {}),
  }));
}

/** Starts, fills and passes a QC order so the lot becomes FEFO ready. */
export async function passQc(request: APIRequestContext, orderId: string) {
  await post(request, `/api/quality-control/orders/${orderId}/start`, { role: "inspector", body: {} });
  const detail = await get<QcOrder>(request, `/api/quality-control/orders/${orderId}`, "inspector");
  const results = passingResults(detail.order.tests);
  await put(request, `/api/quality-control/orders/${orderId}/results`, { role: "inspector", body: { results } });
  const passed = await post<{ order: { status: string; lot: { status: string; qcStatus: string } } }>(
    request,
    `/api/quality-control/orders/${orderId}/pass`,
    { role: "inspector", body: {} },
  );
  expect(passed.order.status).toBe("PASSED");
  expect(passed.order.lot.status).toBe("READY_PICK");
  return passed;
}

export type PickView = {
  id: string;
  status: string;
  pickedUnits: number;
  shortageUnits: number;
  materialSku: string;
  currentAllocationId: string | null;
  allocations: {
    id: string;
    lotNumber: string;
    containerCode: string;
    qrZoneCode: string;
    plannedUnits: number;
    isCurrent: boolean;
    status: string;
  }[];
};

/** Walks every allocation through scan → lot → confirm, in FEFO order. */
export async function executePick(request: APIRequestContext, pickId: string) {
  await post(request, `/api/picks/${pickId}/reserve`, { body: {} });
  await post(request, `/api/picks/${pickId}/start`, { body: {} });

  for (;;) {
    const pick = await get<PickView>(request, `/api/picks/${pickId}`);
    if (!pick.currentAllocationId) return pick;
    const line = pick.allocations.find((allocation) => allocation.isCurrent)!;

    await post(request, `/api/picks/${pickId}/allocations/${line.id}/verify-location`, {
      body: { qrValue: qr(pick.materialSku, line.containerCode, line.qrZoneCode.replace(/^Z/, "")) },
    });
    await post(request, `/api/picks/${pickId}/allocations/${line.id}/verify-lot`, {
      body: { lotNumber: line.lotNumber },
    });
    await post(request, `/api/picks/${pickId}/allocations/${line.id}/confirm`, {
      body: { actualUnits: line.plannedUnits },
      idempotencyKey: key(`e2e-confirm-${line.id}`),
    });
  }
}

/** Far-future expiry so a test lot never falls foul of the expiry guard. */
export function futureExpiry(daysFromNow = 400) {
  return new Date(Date.now() + daysFromNow * 86_400_000).toISOString();
}
