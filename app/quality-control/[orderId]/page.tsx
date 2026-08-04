"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Button,
  Card,
  ErrorBanner,
  ExpiryBadge,
  Field,
  Pill,
  SkeletonDetail,
  Stat,
  inputClass,
  statusTone,
} from "../../_components/ui";
import { api, errorOf, type ApiError } from "../../_lib/api";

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
    expiryDateKey: string;
    expiryState: string;
    daysUntilExpiry: number;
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
type DraftEntry = { resultStatus: ResultStatus; value: string; note: string };
type Draft = Record<string, DraftEntry>;

const VERDICT_STATUSES: ResultStatus[] = ["PASS", "FAIL", "NOT_APPLICABLE"];

const TEST_HINTS: Record<string, string> = {
  PACKAGING_CONDITION: "Bags or cartons intact, clean, and undamaged.",
  LABEL_MATERIAL_MATCH: "Supplier label matches the material received.",
  LOT_NUMBER_MATCH: "Supplier lot number matches the delivery note.",
  REMAINING_SHELF_LIFE: "Calculated from the expiry date recorded at receiving — not entered here.",
  APPEARANCE: "Visual check — colour, odour, and contamination.",
  ADDITIONAL_NOTES: "Optional observations for the record.",
};

const STATUS_LABELS: Record<ResultStatus, string> = {
  PASS: "Pass",
  FAIL: "Fail",
  NOT_APPLICABLE: "N/A",
};

function isShelfLifeTest(test: Test) {
  return test.code === "REMAINING_SHELF_LIFE";
}

/** Appearance uses CHOICE with the same values as the verdict — one control, not two. */
function isAppearanceStyleChoice(test: Test) {
  return (
    test.resultType === "CHOICE" &&
    test.allowedValues.length > 0 &&
    test.allowedValues.every((value) => VERDICT_STATUSES.includes(value as ResultStatus))
  );
}

function defaultValueFor(test: Test, resultStatus: ResultStatus) {
  switch (test.resultType) {
    case "BOOLEAN":
      return "true";
    case "NUMERIC":
    case "TEXT":
      return "";
    case "CHOICE":
      if (isAppearanceStyleChoice(test)) {
        return resultStatus === "NOT_APPLICABLE" ? "NOT_APPLICABLE" : resultStatus;
      }
      return test.allowedValues[0] ?? "";
    default:
      return "";
  }
}

function draftFrom(tests: Test[]): Draft {
  return Object.fromEntries(
    tests.map((test) => {
      const resultStatus = test.result?.resultStatus ?? "PASS";
      const savedValue =
        test.result?.booleanValue != null
          ? String(test.result.booleanValue)
          : test.result?.numericValue != null
            ? String(test.result.numericValue)
            : (test.result?.textValue ?? test.result?.choiceValue ?? "");

      return [
        test.id,
        {
          resultStatus,
          value: savedValue || defaultValueFor(test, resultStatus),
          note: test.result?.note ?? "",
        },
      ];
    }),
  );
}

function resolveValue(test: Test, entry: DraftEntry) {
  if (entry.resultStatus === "NOT_APPLICABLE") return "";
  if (test.resultType === "BOOLEAN") return entry.value || "true";
  if (test.resultType === "CHOICE") {
    if (entry.value && test.allowedValues.includes(entry.value)) return entry.value;
    // NOT_APPLICABLE already returned above, so the status is PASS or FAIL here.
    if (isAppearanceStyleChoice(test)) return entry.resultStatus;
    return test.allowedValues[0] ?? "";
  }
  return entry.value;
}

function formatChoiceLabel(value: string) {
  if (value === "NOT_APPLICABLE") return "Not applicable";
  if (value === "PASS") return "Pass";
  if (value === "FAIL") return "Fail";
  return value.replaceAll("_", " ");
}

function patchDraft(test: Test, entry: DraftEntry, patch: Partial<DraftEntry>): DraftEntry {
  const next: DraftEntry = { ...entry, ...patch };

  if (patch.resultStatus !== undefined) {
    if (isAppearanceStyleChoice(test)) {
      next.value =
        patch.resultStatus === "NOT_APPLICABLE" ? "NOT_APPLICABLE" : patch.resultStatus;
    } else if (test.resultType === "CHOICE" && !next.value) {
      next.value = defaultValueFor(test, patch.resultStatus);
    }
  }

  return next;
}

/** Draft → API payload, with safe defaults so CHOICE tests never send an empty value. */
function toResults(tests: Test[], draft: Draft, daysUntilExpiry: number) {
  return tests.map((test) => {
    const entry = draft[test.id];
    const base = { testDefinitionId: test.id, resultStatus: entry.resultStatus, note: entry.note.trim() || null };
    if (entry.resultStatus === "NOT_APPLICABLE") return base;

    if (isShelfLifeTest(test)) {
      return { ...base, numericValue: daysUntilExpiry };
    }

    switch (test.resultType) {
      case "BOOLEAN":
        return { ...base, booleanValue: resolveValue(test, entry) === "true" };
      case "NUMERIC":
        return { ...base, numericValue: Number(resolveValue(test, entry)) };
      case "TEXT":
        return { ...base, textValue: resolveValue(test, entry) };
      case "CHOICE":
        return { ...base, choiceValue: resolveValue(test, entry) };
      default:
        return base;
    }
  });
}

function validateDraft(tests: Test[], draft: Draft): string | null {
  for (const test of tests) {
    const entry = draft[test.id];
    if (!entry) continue;

    if (entry.resultStatus === "NOT_APPLICABLE") {
      if (test.isRequired && !entry.note.trim()) {
        return `"${test.name}" needs a short note when marked N/A.`;
      }
      continue;
    }

    if (test.resultType === "NUMERIC" && !isShelfLifeTest(test)) {
      const value = Number(resolveValue(test, entry));
      if (!Number.isFinite(value)) return `"${test.name}" needs a number${test.unit ? ` (${test.unit})` : ""}.`;
    }

    if (test.resultType === "TEXT" && test.isRequired && !resolveValue(test, entry).trim()) {
      return `"${test.name}" cannot be empty.`;
    }

    if (test.resultType === "CHOICE") {
      const choice = resolveValue(test, entry);
      if (!test.allowedValues.includes(choice)) {
        return `"${test.name}" — pick one of: ${test.allowedValues.map(formatChoiceLabel).join(", ")}.`;
      }
    }
  }
  return null;
}

function friendlyError(error: unknown): ApiError | null {
  if (!error) return null;
  const info = errorOf(error);
  const testCode = info.details?.testCode;
  if (info.code === "RESULT_INVALID" && typeof testCode === "string") {
    const allowed = info.details?.allowedValues;
    const choices =
      Array.isArray(allowed) && allowed.length
        ? ` Allowed: ${allowed.map((v) => formatChoiceLabel(String(v))).join(", ")}.`
        : "";
    return {
      ...info,
      message: `Checklist incomplete — fix "${testCode.replaceAll("_", " ")}" and try again.${choices}`,
    };
  }
  if (info.code === "MANDATORY_TEST_INCOMPLETE") {
    return { ...info, message: "Complete every required checklist item before submitting." };
  }
  return info;
}

function VerdictButtons({
  value,
  disabled,
  onChange,
  allowNotApplicable = true,
}: {
  value: ResultStatus;
  disabled: boolean;
  onChange: (status: ResultStatus) => void;
  allowNotApplicable?: boolean;
}) {
  const options = allowNotApplicable ? VERDICT_STATUSES : VERDICT_STATUSES.filter((s) => s !== "NOT_APPLICABLE");
  return (
    <div className="flex gap-2">
      {options.map((status) => (
        <button
          key={status}
          type="button"
          disabled={disabled}
          onClick={() => onChange(status)}
          className={`min-h-10 flex-1 rounded-lg px-2 text-xs font-semibold disabled:opacity-50 ${
            value === status
              ? status === "PASS"
                ? "bg-emerald-600 text-white"
                : status === "FAIL"
                  ? "bg-red-600 text-white"
                  : "bg-surface-muted text-foreground ring-2 ring-accent"
              : "bg-surface-muted text-muted"
          }`}
        >
          {STATUS_LABELS[status]}
        </button>
      ))}
    </div>
  );
}

export default function QualityOrderPage() {
  const { orderId } = useParams<{ orderId: string }>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [failure, setFailure] = useState({ category: "", reason: "", note: "", rejectedUnits: "" });
  const [error, setError] = useState<unknown>(null);
  // Which action is in flight, so only the button that started it spins.
  const [pending, setPending] = useState<string | null>(null);
  const busy = pending !== null;

  const load = useCallback(async () => {
    const result = await api<Detail>(`/api/quality-control/orders/${orderId}`);
    setDetail(result);
    setDraft(draftFrom(result.order.tests));
  }, [orderId]);

  useEffect(() => {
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

  const displayError = friendlyError(error);

  async function run(key: string, action: () => Promise<unknown>, options?: { validate?: boolean }) {
    if (options?.validate && detail) {
      const message = validateDraft(detail.order.tests, draft);
      if (message) {
        setError(new Error(message));
        return;
      }
    }

    setPending(key);
    setError(null);
    try {
      await action();
      await load();
    } catch (caught) {
      setError(caught);
      await load().catch(() => undefined);
    } finally {
      setPending(null);
    }
  }

  function updateTest(test: Test, patch: Partial<DraftEntry>) {
    const entry = draft[test.id];
    if (!entry) return;
    setDraft({ ...draft, [test.id]: patchDraft(test, entry, patch) });
  }

  const checklistProgress = useMemo(() => {
    if (!detail) return { done: 0, total: 0 };
    const total = detail.order.tests.filter((test) => test.isRequired).length;
    const done = detail.order.tests.filter((test) => {
      if (!test.isRequired) return false;
      const entry = draft[test.id];
      if (!entry) return false;
      if (entry.resultStatus === "NOT_APPLICABLE") return Boolean(entry.note.trim());
      if (isShelfLifeTest(test)) return entry.resultStatus === "PASS" || entry.resultStatus === "FAIL";
      if (test.resultType === "NUMERIC") return Number.isFinite(Number(resolveValue(test, entry)));
      if (test.resultType === "TEXT") return Boolean(resolveValue(test, entry).trim());
      if (test.resultType === "BOOLEAN") return true;
      if (test.resultType === "CHOICE") return test.allowedValues.includes(resolveValue(test, entry));
      return true;
    }).length;
    return { done, total };
  }, [detail, draft]);

  if (!detail) {
    return (
      <>
        <h1 className="text-2xl font-bold">QC order</h1>
        <ErrorBanner error={displayError ?? error} onDismiss={() => setError(null)} />
        {!error && <SkeletonDetail />}
      </>
    );
  }

  const { order } = detail;
  const inspecting = order.status === "IN_INSPECTION" || order.status === "PARTIALLY_PASSED";
  const waiting = order.status === "WAITING_FOR_QC" || order.status === "RETEST_REQUIRED";
  const rejectedUnits = Number(failure.rejectedUnits);
  const isPartialReject =
    Boolean(failure.rejectedUnits) && Number.isFinite(rejectedUnits) && rejectedUnits < order.lot.onHandUnits;
  const passedIfPartial = isPartialReject ? order.lot.onHandUnits - rejectedUnits : null;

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
      <ErrorBanner error={displayError ?? error} onDismiss={() => setError(null)} />

      <Card title="Lot">
        <div className="flex flex-wrap items-center gap-2">
          <ExpiryBadge state={order.lot.expiryState} />
          <Pill tone={statusTone(order.lot.status)}>{order.lot.status.replaceAll("_", " ")}</Pill>
          {order.lot.reservedUnits > 0 && <Pill tone="warn">{order.lot.reservedUnits} reserved</Pill>}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Stat label="On hand" value={`${order.lot.onHandUnits} ${order.material.displayUnit}`} />
          <Stat label="Expiry" value={order.lot.expiryDateKey} />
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
          loading={pending === "start"}
          disabled={busy}
          onClick={() =>
            run("start", () =>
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

      <Card
        title="Inspection checklist"
        action={
          inspecting ? (
            <span className="text-xs font-semibold text-muted">
              {checklistProgress.done}/{checklistProgress.total} required
            </span>
          ) : undefined
        }
      >
        <p className="mb-4 text-xs text-muted">
          Mark each item Pass, Fail, or N/A. Remaining shelf life is calculated from the expiry date recorded at
          receiving — it does not change the lot expiry.
        </p>
        <div className="space-y-5">
          {order.tests.map((test) => {
            const entry = draft[test.id];
            if (!entry) return null;
            const hint = TEST_HINTS[test.code];
            const appearanceChoice = isAppearanceStyleChoice(test);

            return (
              <div key={test.id} className="space-y-3 rounded-lg border border-line bg-surface-muted/40 p-3">
                <div>
                  <p className="text-sm font-semibold">
                    {test.name}
                    {test.isRequired && <span className="ml-1 text-red-500">*</span>}
                  </p>
                  {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
                </div>

                {isShelfLifeTest(test) ? (
                  <>
                    <div className="rounded-lg bg-surface-muted px-3 py-2 text-sm">
                      <span className="font-semibold tabular">{order.lot.daysUntilExpiry}</span>
                      <span className="text-muted"> days remaining</span>
                      <span className="mx-2 text-muted">·</span>
                      <span className="text-muted">expiry {order.lot.expiryDateKey}</span>
                    </div>
                    <Field label="Verify against label">
                      <VerdictButtons
                        value={entry.resultStatus}
                        disabled={!inspecting}
                        allowNotApplicable={false}
                        onChange={(status) => updateTest(test, { resultStatus: status })}
                      />
                    </Field>
                  </>
                ) : appearanceChoice ? (
                  <Field label="Visual result">
                    <VerdictButtons
                      value={entry.resultStatus}
                      disabled={!inspecting}
                      onChange={(status) => updateTest(test, { resultStatus: status, value: status })}
                    />
                  </Field>
                ) : (
                  <>
                    <Field label="Result">
                      <VerdictButtons
                        value={entry.resultStatus}
                        disabled={!inspecting}
                        onChange={(status) => updateTest(test, { resultStatus: status })}
                      />
                    </Field>

                    {entry.resultStatus !== "NOT_APPLICABLE" && test.resultType === "BOOLEAN" && (
                      <Field label="Finding">
                        <select
                          className={inputClass}
                          disabled={!inspecting}
                          value={entry.value || "true"}
                          onChange={(event) => updateTest(test, { value: event.target.value })}
                        >
                          <option value="true">Conforms — OK</option>
                          <option value="false">Does not conform</option>
                        </select>
                      </Field>
                    )}

                    {entry.resultStatus !== "NOT_APPLICABLE" &&
                      test.resultType === "NUMERIC" &&
                      !isShelfLifeTest(test) && (
                      <Field label={`Value${test.unit ? ` (${test.unit})` : ""}`}>
                        <input
                          type="number"
                          min={test.minimumValue ?? undefined}
                          max={test.maximumValue ?? undefined}
                          className={`${inputClass} tabular`}
                          disabled={!inspecting}
                          placeholder={test.unit ? `e.g. 30 ${test.unit}` : "Enter value"}
                          value={entry.value}
                          onChange={(event) => updateTest(test, { value: event.target.value })}
                        />
                      </Field>
                    )}

                    {entry.resultStatus !== "NOT_APPLICABLE" && test.resultType === "TEXT" && (
                      <Field label={test.isRequired ? "Notes" : "Notes (optional)"}>
                        <input
                          className={inputClass}
                          disabled={!inspecting}
                          placeholder="Observation…"
                          value={entry.value}
                          onChange={(event) => updateTest(test, { value: event.target.value })}
                        />
                      </Field>
                    )}

                    {entry.resultStatus !== "NOT_APPLICABLE" && test.resultType === "CHOICE" && (
                      <Field label="Selection">
                        <select
                          className={inputClass}
                          disabled={!inspecting}
                          value={resolveValue(test, entry)}
                          onChange={(event) => updateTest(test, { value: event.target.value })}
                        >
                          {test.allowedValues.map((value) => (
                            <option key={value} value={value}>
                              {formatChoiceLabel(value)}
                            </option>
                          ))}
                        </select>
                      </Field>
                    )}
                  </>
                )}

                <Field
                  label="Note"
                  hint={
                    entry.resultStatus === "NOT_APPLICABLE" && test.isRequired
                      ? "Required when marked N/A."
                      : "Optional."
                  }
                >
                  <input
                    className={inputClass}
                    placeholder="Add context for the record…"
                    disabled={!inspecting}
                    value={entry.note}
                    onChange={(event) => updateTest(test, { note: event.target.value })}
                  />
                </Field>
              </div>
            );
          })}
        </div>

        {inspecting && (
          <div className="mt-5 space-y-2 border-t border-line pt-4">
            <Button
              variant="secondary"
              full
              loading={pending === "save"}
              disabled={busy}
              onClick={() =>
                run(
                  "save",
                  () =>
                    api(`/api/quality-control/orders/${order.id}/results`, {
                      method: "PUT",
                      body: { results: toResults(order.tests, draft, order.lot.daysUntilExpiry), version: order.version },
                    }),
                  { validate: true },
                )
              }
            >
              Save progress
            </Button>
            <Button
              full
              loading={pending === "pass"}
              disabled={busy || !order.lot.isPickableByExpiry}
              onClick={() =>
                run(
                  "pass",
                  () =>
                    api(`/api/quality-control/orders/${order.id}/pass`, {
                      method: "POST",
                      body: { results: toResults(order.tests, draft, order.lot.daysUntilExpiry), version: order.version },
                    }),
                  { validate: true },
                )
              }
            >
              Pass entire lot — release to FEFO
            </Button>
          </div>
        )}
      </Card>

      {inspecting && (
        <Card title="Reject or partially pass">
          <p className="mb-4 text-xs text-muted">
            Use this when some or all units fail inspection. Checklist above must be complete first.
          </p>
          <div className="space-y-3">
            <Field label="Issue category" hint="e.g. Packaging damage, Moisture, Label mismatch">
              <input
                className={inputClass}
                placeholder="Category"
                value={failure.category}
                onChange={(event) => setFailure({ ...failure, category: event.target.value })}
              />
            </Field>
            <Field label="What went wrong?">
              <input
                className={inputClass}
                placeholder="Describe the failure…"
                value={failure.reason}
                onChange={(event) => setFailure({ ...failure, reason: event.target.value })}
              />
            </Field>
            <Field
              label={`Reject quantity (${order.material.displayUnit})`}
              hint={`Leave empty to reject all ${order.lot.onHandUnits}. Enter less to partially pass the rest.`}
            >
              <input
                type="number"
                min={1}
                max={order.lot.onHandUnits}
                className={`${inputClass} tabular`}
                placeholder={`Max ${order.lot.onHandUnits}`}
                value={failure.rejectedUnits}
                onChange={(event) => setFailure({ ...failure, rejectedUnits: event.target.value })}
              />
            </Field>
            {passedIfPartial != null && passedIfPartial > 0 && (
              <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
                Partial pass will release <strong>{passedIfPartial}</strong> {order.material.displayUnit} to FEFO and
                reject <strong>{rejectedUnits}</strong>.
              </p>
            )}
            <Field label="QC note (optional)">
              <input
                className={inputClass}
                placeholder="Internal note…"
                value={failure.note}
                onChange={(event) => setFailure({ ...failure, note: event.target.value })}
              />
            </Field>
            <Button
              variant="danger"
              full
              loading={pending === "reject"}
              disabled={busy || !failure.category.trim() || !failure.reason.trim()}
              onClick={() => {
                const rejected = Number(failure.rejectedUnits);
                const partial = Boolean(failure.rejectedUnits) && rejected < order.lot.onHandUnits;
                void run(
                  "reject",
                  () =>
                    api(
                      `/api/quality-control/orders/${order.id}/${partial ? "partial-pass" : "fail"}`,
                      {
                        method: "POST",
                        body: partial
                          ? {
                              inspectedUnits: order.lot.onHandUnits,
                              passedUnits: order.lot.onHandUnits - rejected,
                              rejectedUnits: rejected,
                              failureCategory: failure.category.trim(),
                              failureReason: failure.reason.trim(),
                              resultNote: failure.note.trim() || undefined,
                              results: toResults(order.tests, draft, order.lot.daysUntilExpiry),
                              version: order.version,
                            }
                          : {
                              failureCategory: failure.category.trim(),
                              failureReason: failure.reason.trim(),
                              resultNote: failure.note.trim() || undefined,
                              results: toResults(order.tests, draft, order.lot.daysUntilExpiry),
                              version: order.version,
                            },
                      },
                    ),
                  { validate: true },
                );
              }}
            >
              {isPartialReject ? "Partially pass remaining units" : "Reject entire lot"}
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
