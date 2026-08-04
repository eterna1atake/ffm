"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { QrScanner } from "../../_components/QrScanner";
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
import { api, newIdempotencyKey } from "../../_lib/api";

type Allocation = {
  id: string;
  sequence: number;
  lotNumber: string;
  qrZoneCode: string;
  containerCode: string;
  plannedUnits: number;
  pickedUnits: number;
  status: string;
  locationVerified: boolean;
  lotVerified: boolean;
  effectiveExpiry: string;
  expiryState: string;
  shortPickReason: string | null;
  isCurrent: boolean;
};
type Pick = {
  id: string;
  pickNumber: string;
  status: string;
  materialName: string;
  materialSku: string;
  displayUnit: string;
  destination: string;
  requestedUnits: number;
  allocatedUnits: number;
  pickedUnits: number;
  shortageUnits: number;
  note: string | null;
  currentAllocationId: string | null;
  allocations: Allocation[];
};

export default function PickExecutionPage() {
  const { pickId } = useParams<{ pickId: string }>();
  const [pick, setPick] = useState<Pick | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Which action is in flight, so only the button that started it spins.
  const [pending, setPending] = useState<string | null>(null);
  const busy = pending !== null;
  const [lotInput, setLotInput] = useState("");
  const [countInput, setCountInput] = useState("");
  const [shortReason, setShortReason] = useState("");

  const load = useCallback(async () => {
    const result = await api<Pick>(`/api/picks/${pickId}`);
    setPick(result);
    const current = result.allocations.find((line) => line.isCurrent);
    setCountInput(current ? String(current.plannedUnits) : "");
    setLotInput("");
  }, [pickId]);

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

  async function run(key: string, action: () => Promise<unknown>) {
    setPending(key);
    setError(null);
    try {
      await action();
      await load();
    } catch (caught) {
      setError(caught);
      // FEFO may have been replanned server-side; always re-read.
      await load().catch(() => undefined);
    } finally {
      setPending(null);
    }
  }

  if (!pick) {
    return (
      <>
        <h1 className="text-2xl font-bold">Pick order</h1>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        {!error && <SkeletonDetail />}
      </>
    );
  }

  const current = pick.allocations.find((line) => line.isCurrent) ?? null;

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{pick.materialName}</h1>
          <p className="font-mono text-xs text-muted">
            {pick.pickNumber} → {pick.destination}
          </p>
        </div>
        <Pill tone={statusTone(pick.status)}>{pick.status.replaceAll("_", " ")}</Pill>
      </div>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-4 gap-2">
        <Stat label="Requested" value={pick.requestedUnits} />
        <Stat label="Allocated" value={pick.allocatedUnits} />
        <Stat label="Picked" value={pick.pickedUnits} />
        <Stat label="Short" value={pick.shortageUnits} tone={pick.shortageUnits > 0 ? "bad" : undefined} />
      </div>

      {pick.status === "PLANNED" && (
        <Button
          full
          loading={pending === "reserve"}
          disabled={busy}
          onClick={() => run("reserve", () => api(`/api/picks/${pick.id}/reserve`, { method: "POST", body: {} }))}
        >
          Reserve stock
        </Button>
      )}
      {pick.status === "EXCEPTION" && (
        <Button
          variant="secondary"
          full
          loading={pending === "recalculate"}
          disabled={busy}
          onClick={() => run("recalculate", () => api(`/api/picks/${pick.id}/recalculate`, { method: "POST", body: {} }))}
        >
          Recalculate FEFO plan
        </Button>
      )}
      {pick.status === "RESERVED" && (
        <Button
          full
          loading={pending === "start"}
          disabled={busy}
          onClick={() => run("start", () => api(`/api/picks/${pick.id}/start`, { method: "POST", body: {} }))}
        >
          Start picking
        </Button>
      )}

      {pick.status === "IN_PROGRESS" && current && (
        <Card title={`Step ${current.sequence} — lot ${current.lotNumber}`}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Pill tone="info">
              {current.containerCode} · {current.qrZoneCode}
            </Pill>
            <ExpiryBadge state={current.expiryState} />
            <span className="tabular text-sm font-semibold">
              {current.plannedUnits} {pick.displayUnit}
            </span>
          </div>

          {!current.locationVerified ? (
            <QrScanner
              label="Scan the zone QR"
              busy={busy}
              hint={`Expected: ${current.containerCode} · ${current.qrZoneCode}`}
              onScan={(qrValue) =>
                run("verify-location", () =>
                  api(`/api/picks/${pick.id}/allocations/${current.id}/verify-location`, {
                    method: "POST",
                    body: { qrValue },
                  }),
                )
              }
            />
          ) : !current.lotVerified ? (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void run("verify-lot", () =>
                  api(`/api/picks/${pick.id}/allocations/${current.id}/verify-lot`, {
                    method: "POST",
                    body: { lotNumber: lotInput },
                  }),
                );
              }}
            >
              <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
                ✓ Zone verified. Now read the lot number off the stock.
              </p>
              <Field label="Lot number">
                <input
                  className={`${inputClass} font-mono uppercase`}
                  value={lotInput}
                  onChange={(event) => setLotInput(event.target.value)}
                  autoFocus
                  required
                />
              </Field>
              <Button type="submit" full loading={pending === "verify-lot"} disabled={busy || !lotInput.trim()}>
                Verify lot
              </Button>
            </form>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                const actual = Number(countInput);
                void run("confirm", () =>
                  api(`/api/picks/${pick.id}/allocations/${current.id}/confirm`, {
                    method: "POST",
                    body: {
                      actualUnits: actual,
                      shortPickReason: actual < current.plannedUnits ? shortReason : null,
                    },
                    idempotencyKey: newIdempotencyKey(),
                  }),
                );
              }}
            >
              <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
                ✓ Zone and lot verified. Enter the quantity you physically took.
              </p>
              <Field label={`Picked (${pick.displayUnit})`} hint={`Allocated: ${current.plannedUnits}`}>
                <input
                  type="number"
                  min={1}
                  max={current.plannedUnits}
                  className={`${inputClass} tabular`}
                  value={countInput}
                  onChange={(event) => setCountInput(event.target.value)}
                  required
                />
              </Field>
              {Number(countInput) < current.plannedUnits && (
                <Field label="Short pick reason">
                  <input
                    className={inputClass}
                    value={shortReason}
                    onChange={(event) => setShortReason(event.target.value)}
                    required
                  />
                </Field>
              )}
              <Button type="submit" full loading={pending === "confirm"} disabled={busy}>
                Confirm pick
              </Button>
            </form>
          )}
        </Card>
      )}

      <Card title="FEFO plan">
        <ol className="divide-y divide-line">
          {pick.allocations.map((line) => (
            <li key={line.id} className="flex items-center justify-between gap-3 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-mono font-semibold">
                  {line.sequence}. {line.lotNumber}
                </p>
                <p className="text-xs text-muted">
                  {line.containerCode} · {line.qrZoneCode} · exp {line.effectiveExpiry.slice(0, 10)}
                  {line.shortPickReason ? ` · ${line.shortPickReason}` : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="tabular text-xs text-muted">
                  {line.pickedUnits}/{line.plannedUnits}
                </span>
                {line.isCurrent && <Pill tone="info">Current</Pill>}
                <Pill tone={statusTone(line.status)}>{line.status.replaceAll("_", " ")}</Pill>
              </div>
            </li>
          ))}
        </ol>
      </Card>

      {!["COMPLETED", "PARTIALLY_PICKED", "CANCELLED"].includes(pick.status) && (
        <Button
          variant="danger"
          full
          loading={pending === "cancel"}
          disabled={busy}
          onClick={() =>
            run("cancel", () =>
              api(`/api/picks/${pick.id}/cancel`, { method: "POST", body: { reason: "Cancelled by operator" } }),
            )
          }
        >
          Cancel pick — releases reservations
        </Button>
      )}
    </>
  );
}
