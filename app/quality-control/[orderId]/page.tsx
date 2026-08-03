"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Card,
  ErrorBanner,
  ExpiryBadge,
  Field,
  Pill,
  Stat,
  inputClass,
  statusTone,
} from "../../_components/ui";
import { api } from "../../_lib/api";

type ResultStatus = "PASS" | "FAIL" | "NOT_APPLICABLE";

type Test = {
  id: string;
  code: string;
  name: string;
  resultType: "BOOLEAN" | "NUMERIC" | "TEXT" | "CHOICE" | "DOCUMENT";
  isRequired: boolean;
  unit: string | null;
  minimumValue: number | null;
  maximumValue: number | null;
  allowedValues: string[];
  result: {
    resultStatus: ResultStatus;
    booleanValue: boolean | null;
    numericValue: number | null;
    textValue: string | null;
    choiceValue: string | null;
    note: string | null;
  } | null;
};

type Order = {
  id: string;
  qcNumber: string;
  status: string;
  version: number;
  material: { name: string; sku: string; displayUnit: string };
  lot: {
    lotNumber: string;
    expiryAt: string;
    expiryState: string;
    isPickableByExpiry: boolean;
    status: string;
    qcStatus: string;
    onHandUnits: number;
    reservedUnits: number;
    locations: { containerCode: string; qrZoneCode: string; quantityUnits: number }[];
  };
  tests: Test[];
  inspectedUnits: number | null;
  passedUnits: number | null;
  rejectedUnits: number | null;
  failureCategory: string | null;
  failureReason: string | null;
  returnPreparation: { id: string; returnNumber: string; status: string; quantityUnits: number } | null;
};

type Detail = { order: Order; audit: { action: string; actorId: string; createdAt: string }[] };
type Draft = Record<string, { resultStatus: ResultStatus; value: string; note: string }>;

function draftFrom(tests: Test[]): Draft {
  return Object.fromEntries(
    tests.map((test) => [
      test.id,
      {
        resultStatus: test.result?.resultStatus ?? "PASS",
        value:
          test.result?.booleanValue != null
            ? String(test.result.booleanValue)
            : test.result?.numericValue != null
              ? String(test.result.numericValue)
              : (test.result?.textValue ?? test.result?.choiceValue ?? ""),
        note: test.result?.note ?? "",
      },
    ]),
  );
}

/** Draft → API payload, shaped by the test's declared result type. */
function toResults(tests: Test[], draft: Draft) {
  return tests.map((test) => {
    const entry = draft[test.id];
    const base = { testDefinitionId: test.id, resultStatus: entry.resultStatus, note: entry.note || null };
    if (entry.resultStatus === "NOT_APPLICABLE") return base;
    switch (test.resultType) {
      case "BOOLEAN":
        return { ...base, booleanValue: entry.value === "true" };
      case "NUMERIC":
        return { ...base, numericValue: Number(entry.value) };
      case "TEXT":
        return { ...base, textValue: entry.value };
      case "CHOICE":
        return { ...base, choiceValue: entry.value };
      default:
        return base;
    }
  });
}

export default function QualityOrderPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [failure, setFailure] = useState({ category: "", reason: "", note: "", rejectedUnits: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await api<Detail>(`/api/quality-control/orders/${orderId}`);
    setDetail(result);
    setDraft(draftFrom(result.order.tests));
  }, [orderId]);

  useEffect(() => {
    // Async IIFE with a cancel flag: navigating away mid-fetch must not write
    // stale data into an unmounted screen.
    let cancelled = false;
    void (async () => {
      try {
        await load();
      } catch (caught) {
        if (!cancelled) setError(caught);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (caught) {
      setError(caught);
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  if (!detail) {
    return (
      <>
        <h1 className="text-2xl font-bold">QC order</h1>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
      </>
    );
  }

  const { order } = detail;
  const inspecting = order.status === "IN_INSPECTION" || order.status === "PARTIALLY_PASSED";
  const waiting = order.status === "WAITING_FOR_QC" || order.status === "RETEST_REQUIRED";

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{order.material.name}</h1>
          <p className="font-mono text-xs text-muted">
            {order.qcNumber} · lot {order.lot.lotNumber}
          </p>
        </div>
        <Pill tone={statusTone(order.status)}>{order.status.replaceAll("_", " ")}</Pill>
      </div>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <Card title="Lot">
        <div className="flex flex-wrap items-center gap-2">
          <ExpiryBadge state={order.lot.expiryState} />
          <Pill tone={statusTone(order.lot.status)}>{order.lot.status.replaceAll("_", " ")}</Pill>
          {order.lot.reservedUnits > 0 && <Pill tone="warn">{order.lot.reservedUnits} reserved</Pill>}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Stat label="On hand" value={`${order.lot.onHandUnits}`} />
          <Stat label="Expiry" value={order.lot.expiryAt.slice(0, 10)} />
          <Stat label="Locations" value={order.lot.locations.length} />
        </div>
        <ul className="mt-3 space-y-1 text-xs text-muted">
          {order.lot.locations.map((location) => (
            <li key={`${location.containerCode}-${location.qrZoneCode}`} className="flex justify-between">
              <span className="font-mono">
                {location.containerCode} · {location.qrZoneCode}
              </span>
              <span className="tabular">{location.quantityUnits}</span>
            </li>
          ))}
        </ul>
        {!order.lot.isPickableByExpiry && (
          <p className="mt-3 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-600 dark:text-red-400">
            This lot is expired — it cannot pass QC.
          </p>
        )}
      </Card>

      {waiting && (
        <Button
          full
          disabled={busy}
          onClick={() =>
            run(() =>
              api(`/api/quality-control/orders/${order.id}/start`, {
                method: "POST",
                body: { confirmedLotNumber: order.lot.lotNumber, version: order.version },
              }),
            )
          }
        >
          Start inspection
        </Button>
      )}

      <Card title="Inspection checklist">
        <div className="space-y-4">
          {order.tests.map((test) => {
            const entry = draft[test.id];
            if (!entry) return null;
            return (
              <div key={test.id} className="space-y-2 border-b border-line pb-4 last:border-0 last:pb-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">
                    {test.name}
                    {test.isRequired && <span className="ml-1 text-red-500">*</span>}
                  </p>
                  <span className="font-mono text-[10px] text-muted">{test.resultType}</span>
                </div>

                <div className="flex gap-2">
                  {(["PASS", "FAIL", "NOT_APPLICABLE"] as ResultStatus[]).map((status) => (
                    <button
                      key={status}
                      disabled={!inspecting}
                      onClick={() => setDraft({ ...draft, [test.id]: { ...entry, resultStatus: status } })}
                      className={`min-h-9 flex-1 rounded-lg px-2 text-xs font-semibold disabled:opacity-50 ${
                        entry.resultStatus === status ? "bg-accent text-white" : "bg-surface-muted text-muted"
                      }`}
                    >
                      {status === "NOT_APPLICABLE" ? "N/A" : status}
                    </button>
                  ))}
                </div>

                {entry.resultStatus !== "NOT_APPLICABLE" && test.resultType === "BOOLEAN" && (
                  <select
                    className={inputClass}
                    disabled={!inspecting}
                    value={entry.value || "true"}
                    onChange={(event) => setDraft({ ...draft, [test.id]: { ...entry, value: event.target.value } })}
                  >
                    <option value="true">Conforms</option>
                    <option value="false">Does not conform</option>
                  </select>
                )}
                {entry.resultStatus !== "NOT_APPLICABLE" && test.resultType === "NUMERIC" && (
                  <input
                    type="number"
                    className={`${inputClass} tabular`}
                    disabled={!inspecting}
                    placeholder={test.unit ?? ""}
                    value={entry.value}
                    onChange={(event) => setDraft({ ...draft, [test.id]: { ...entry, value: event.target.value } })}
                  />
                )}
                {entry.resultStatus !== "NOT_APPLICABLE" && test.resultType === "TEXT" && (
                  <input
                    className={inputClass}
                    disabled={!inspecting}
                    value={entry.value}
                    onChange={(event) => setDraft({ ...draft, [test.id]: { ...entry, value: event.target.value } })}
                  />
                )}
                {entry.resultStatus !== "NOT_APPLICABLE" && test.resultType === "CHOICE" && (
                  <select
                    className={inputClass}
                    disabled={!inspecting}
                    value={entry.value || test.allowedValues[0]}
                    onChange={(event) => setDraft({ ...draft, [test.id]: { ...entry, value: event.target.value } })}
                  >
                    {test.allowedValues.map((value) => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                )}
                <input
                  className={inputClass}
                  placeholder="Note"
                  disabled={!inspecting}
                  value={entry.note}
                  onChange={(event) => setDraft({ ...draft, [test.id]: { ...entry, note: event.target.value } })}
                />
              </div>
            );
          })}
        </div>

        {inspecting && (
          <div className="mt-4 space-y-2">
            <Button
              variant="secondary"
              full
              disabled={busy}
              onClick={() =>
                run(() =>
                  api(`/api/quality-control/orders/${order.id}/results`, {
                    method: "PUT",
                    body: { results: toResults(order.tests, draft), version: order.version },
                  }),
                )
              }
            >
              Save results
            </Button>
            <Button
              full
              disabled={busy || !order.lot.isPickableByExpiry}
              onClick={() =>
                run(() =>
                  api(`/api/quality-control/orders/${order.id}/pass`, {
                    method: "POST",
                    body: { results: toResults(order.tests, draft), version: order.version },
                  }),
                )
              }
            >
              Pass — release to FEFO
            </Button>
          </div>
        )}
      </Card>

      {inspecting && (
        <Card title="Reject or partially pass">
          <div className="space-y-3">
            <Field label="Failure category">
              <input
                className={inputClass}
                value={failure.category}
                onChange={(event) => setFailure({ ...failure, category: event.target.value })}
              />
            </Field>
            <Field label="Failure reason">
              <input
                className={inputClass}
                value={failure.reason}
                onChange={(event) => setFailure({ ...failure, reason: event.target.value })}
              />
            </Field>
            <Field
              label={`Rejected quantity (${order.material.displayUnit})`}
              hint={`Leave blank to reject all ${order.lot.onHandUnits}. A partial reject keeps the rest FEFO ready.`}
            >
              <input
                type="number"
                min={1}
                className={`${inputClass} tabular`}
                value={failure.rejectedUnits}
                onChange={(event) => setFailure({ ...failure, rejectedUnits: event.target.value })}
              />
            </Field>
            <Button
              variant="danger"
              full
              disabled={busy || !failure.category || !failure.reason}
              onClick={() => {
                const rejected = Number(failure.rejectedUnits);
                const partial = Boolean(failure.rejectedUnits) && rejected < order.lot.onHandUnits;
                void run(() =>
                  api(
                    `/api/quality-control/orders/${order.id}/${partial ? "partial-pass" : "fail"}`,
                    {
                      method: "POST",
                      body: partial
                        ? {
                            inspectedUnits: order.lot.onHandUnits,
                            passedUnits: order.lot.onHandUnits - rejected,
                            rejectedUnits: rejected,
                            failureCategory: failure.category,
                            failureReason: failure.reason,
                            resultNote: failure.note || undefined,
                            results: toResults(order.tests, draft),
                            version: order.version,
                          }
                        : {
                            failureCategory: failure.category,
                            failureReason: failure.reason,
                            resultNote: failure.note || undefined,
                            results: toResults(order.tests, draft),
                            version: order.version,
                          },
                    },
                  ),
                );
              }}
            >
              {failure.rejectedUnits && Number(failure.rejectedUnits) < order.lot.onHandUnits
                ? "Partially pass"
                : "Reject entire lot"}
            </Button>
          </div>
        </Card>
      )}

      {order.returnPreparation && (
        <Card title="Return to supplier">
          <div className="flex items-center justify-between">
            <div>
              <p className="font-mono text-sm">{order.returnPreparation.returnNumber}</p>
              <p className="text-xs text-muted">
                {order.returnPreparation.quantityUnits} {order.material.displayUnit}
              </p>
            </div>
            <Pill tone={statusTone(order.returnPreparation.status)}>
              {order.returnPreparation.status.replaceAll("_", " ")}
            </Pill>
          </div>
        </Card>
      )}

      <Card title="Audit trail">
        <ul className="space-y-2 text-xs">
          {detail.audit.map((entry, index) => (
            <li key={index} className="flex justify-between gap-3">
              <span className="font-semibold">{entry.action.replaceAll("_", " ")}</span>
              <span className="text-muted">
                {entry.actorId} · {new Date(entry.createdAt).toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
