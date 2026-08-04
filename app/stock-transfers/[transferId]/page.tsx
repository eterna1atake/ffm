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
  inputClass,
  statusTone,
} from "../../_components/ui";
import { api, newIdempotencyKey } from "../../_lib/api";

type Endpoint = { zoneId: string; qrZoneCode: string; containerCode: string } | null;
type Transfer = {
  id: string;
  transferNumber: string;
  status: string;
  materialName: string;
  materialSku: string;
  displayUnit: string;
  quantityUnits: number;
  reasonCode: string | null;
  source: (NonNullable<Endpoint> & { lotNumber: string | null; stockLineId: string | null }) | null;
  destination: Endpoint;
  lotVerified: boolean;
  reservationSecondsLeft: number | null;
};
type Lot = {
  stockLineId: string;
  lotNumber: string;
  availableUnits: number;
  onHandUnits: number;
  expiryAt: string;
  expiryState: string;
  fefoEligible: boolean;
  sufficient: boolean;
};

/** The wizard order is fixed by the domain; the UI only reflects where you are. */
const STEPS = ["Source", "Lot", "Destination", "Reserve", "Verify", "Confirm"] as const;

function stepIndex(transfer: Transfer) {
  if (transfer.status === "DRAFT") return 0;
  if (transfer.status === "SOURCE_VERIFIED") return transfer.source?.stockLineId ? 2 : 1;
  if (transfer.status === "DESTINATION_VERIFIED") return 3;
  if (transfer.status === "RESERVED") return 4;
  if (transfer.status === "READY_TO_CONFIRM") return 5;
  return STEPS.length;
}

export default function TransferDetailPage() {
  const { transferId } = useParams<{ transferId: string }>();
  const [transfer, setTransfer] = useState<Transfer | null>(null);
  const [lots, setLots] = useState<Lot[]>([]);
  const [lotInput, setLotInput] = useState("");
  const [error, setError] = useState<unknown>(null);
  // Which action is in flight, so only the button that started it spins.
  const [pending, setPending] = useState<string | null>(null);
  const busy = pending !== null;

  const load = useCallback(async () => {
    setTransfer(await api<Transfer>(`/api/stock-transfers/${transferId}`));
  }, [transferId]);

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
      await load().catch(() => undefined);
    } finally {
      setPending(null);
    }
  }

  if (!transfer) {
    return (
      <>
        <h1 className="text-2xl font-bold">Transfer</h1>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        {!error && <SkeletonDetail />}
      </>
    );
  }

  const step = stepIndex(transfer);

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{transfer.materialName}</h1>
          <p className="font-mono text-xs text-muted">
            {transfer.transferNumber} · {transfer.quantityUnits} {transfer.displayUnit}
          </p>
        </div>
        <Pill tone={statusTone(transfer.status)}>{transfer.status.replaceAll("_", " ")}</Pill>
      </div>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <ol className="flex flex-wrap gap-1 text-[10px] font-semibold uppercase">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className={`rounded px-2 py-1 ${
              index < step ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : index === step ? "bg-accent text-white" : "bg-surface-muted text-muted"
            }`}
          >
            {label}
          </li>
        ))}
      </ol>

      <Card title="Route">
        <div className="flex items-center justify-between text-sm">
          <div>
            <p className="text-xs uppercase text-muted">From</p>
            <p className="font-semibold">
              {transfer.source ? `${transfer.source.containerCode} · ${transfer.source.qrZoneCode}` : "—"}
            </p>
            <p className="font-mono text-xs text-muted">{transfer.source?.lotNumber ?? "no lot selected"}</p>
          </div>
          <span className="text-xl text-muted">→</span>
          <div className="text-right">
            <p className="text-xs uppercase text-muted">To</p>
            <p className="font-semibold">
              {transfer.destination ? `${transfer.destination.containerCode} · ${transfer.destination.qrZoneCode}` : "—"}
            </p>
          </div>
        </div>
        {transfer.reservationSecondsLeft !== null && transfer.reservationSecondsLeft > 0 && (
          <p className="mt-3 rounded-lg bg-amber-500/15 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
            Reservation expires in {Math.floor(transfer.reservationSecondsLeft / 60)} min.
          </p>
        )}
      </Card>

      {transfer.status === "DRAFT" && (
        <Card title="Step 1 — scan the source zone">
          <QrScanner
            busy={busy}
            hint={`Zone must hold ${transfer.materialSku}.`}
            onScan={(qrValue) =>
              run("scan-source", async () => {
                const result = await api<{ lots: Lot[] }>(`/api/stock-transfers/${transfer.id}/scan-source`, {
                  method: "POST",
                  body: { qrValue },
                });
                setLots(result.lots);
              })
            }
          />
        </Card>
      )}

      {transfer.status === "SOURCE_VERIFIED" && (
        <Card title="Step 2 — pick the lot">
          {lots.length === 0 && (
            <Button
              variant="secondary"
              full
              loading={pending === "reload-lots"}
              disabled={busy}
              onClick={() =>
                run("reload-lots", async () => {
                  const result = await api<{ lots: Lot[] }>(`/api/stock-transfers/${transfer.id}/scan-source`, {
                    method: "POST",
                    body: { qrValue: `WMS|V1|LOCATION|${transfer.materialSku}|${transfer.source!.containerCode}|${transfer.source!.qrZoneCode}` },
                  });
                  setLots(result.lots);
                })
              }
            >
              Load lots in this zone
            </Button>
          )}
          <div className="divide-y divide-line">
            {lots.map((lot) => (
              <div key={lot.stockLineId} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-mono font-semibold">{lot.lotNumber}</p>
                  <div className="mt-1 flex items-center gap-2">
                    <ExpiryBadge state={lot.expiryState} />
                    <span className="tabular text-xs text-muted">
                      {lot.availableUnits}/{lot.onHandUnits} free
                    </span>
                  </div>
                </div>
                <Button
                  loading={pending === `select-lot:${lot.stockLineId}`}
                  disabled={busy || !lot.sufficient}
                  onClick={() =>
                    run(`select-lot:${lot.stockLineId}`, () =>
                      api(`/api/stock-transfers/${transfer.id}/select-lot`, {
                        method: "POST",
                        body: { stockLineId: lot.stockLineId },
                      }),
                    )
                  }
                >
                  {lot.sufficient ? "Select" : "Too small"}
                </Button>
              </div>
            ))}
          </div>

          {transfer.source?.stockLineId && (
            <div className="mt-4">
              <p className="mb-2 text-xs text-muted">Lot {transfer.source.lotNumber} selected.</p>
              <QrScanner
                label="Scan the destination zone"
                busy={busy}
                onScan={(qrValue) =>
                  run("scan-destination", () =>
                    api(`/api/stock-transfers/${transfer.id}/scan-destination`, { method: "POST", body: { qrValue } }),
                  )
                }
              />
            </div>
          )}
        </Card>
      )}

      {transfer.status === "DESTINATION_VERIFIED" && (
        <Button
          full
          loading={pending === "reserve"}
          disabled={busy}
          onClick={() => run("reserve", () => api(`/api/stock-transfers/${transfer.id}/reserve`, { method: "POST", body: {} }))}
        >
          Reserve stock and capacity
        </Button>
      )}

      {transfer.status === "RESERVED" && (
        <Card title="Step 5 — verify the lot on the pallet">
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run("verify-lot", () =>
                api(`/api/stock-transfers/${transfer.id}/verify-lot`, {
                  method: "POST",
                  body: { lotNumber: lotInput },
                }),
              );
            }}
          >
            <Field label="Lot number">
              <input
                className={`${inputClass} font-mono uppercase`}
                value={lotInput}
                onChange={(event) => setLotInput(event.target.value)}
                required
                autoFocus
              />
            </Field>
            <Button type="submit" full loading={pending === "verify-lot"} disabled={busy || !lotInput.trim()}>
              Verify lot
            </Button>
          </form>
        </Card>
      )}

      {transfer.status === "READY_TO_CONFIRM" && (
        <Button
          full
          loading={pending === "confirm"}
          disabled={busy}
          onClick={() =>
            run("confirm", () =>
              api(`/api/stock-transfers/${transfer.id}/confirm`, {
                method: "POST",
                body: {},
                idempotencyKey: newIdempotencyKey(),
              }),
            )
          }
        >
          Confirm the move
        </Button>
      )}

      {!["COMPLETED", "CANCELLED"].includes(transfer.status) && (
        <Button
          variant="danger"
          full
          loading={pending === "cancel"}
          disabled={busy}
          onClick={() =>
            run("cancel", () =>
              api(`/api/stock-transfers/${transfer.id}/cancel`, {
                method: "POST",
                body: { reason: "Cancelled by operator" },
              }),
            )
          }
        >
          Cancel transfer
        </Button>
      )}
    </>
  );
}
