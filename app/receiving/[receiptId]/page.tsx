"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Card,
  ErrorBanner,
  Field,
  Pill,
  SkeletonDetail,
  Stat,
  inputClass,
  statusTone,
} from "../../_components/ui";
import { api, newIdempotencyKey } from "../../_lib/api";

type Location = {
  containerCode: string;
  qrZoneCode: string;
  materialName: string;
  materialSku: string;
  unit: string;
  capacityUnits: number;
  currentUnits: number;
  reservedUnits: number;
  remainingUnits: number;
  status: string;
  existingLots: { lotNumber: string; expiryAt: string; quantityUnits: number; status: string }[];
};
type Session = {
  id: string;
  kind: "SESSION";
  status: string;
  step: "ENTER_DETAILS" | "REVIEW";
  location: Location;
  supplierName: string | null;
  supplierLotNumber: string | null;
  expiryAt: string | null;
  quantityUnits: number | null;
  unit: string;
  note: string | null;
  reservationExpiresAt: string;
  version: number;
};
type Receipt = {
  id: string;
  kind: "RECEIPT";
  receiptNumber: string;
  status: string;
  location: Location;
  supplierName: string | null;
  supplierLotNumber: string | null;
  expiryAt: string | null;
  quantityUnits: number | null;
  unit: string;
  remark: string | null;
  completedAt: string | null;
};

const dateInput = (iso: string | null) => (iso ? iso.slice(0, 10) : "");

export default function ReceivingSessionPage() {
  const { receiptId } = useParams<{ receiptId: string }>();
  const router = useRouter();
  const [data, setData] = useState<Session | Receipt | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Which action is in flight, so only the button that started it spins.
  const [pending, setPending] = useState<string | null>(null);
  const busy = pending !== null;
  const [form, setForm] = useState({ supplierName: "", supplierLotNumber: "", expiryAt: "", quantityUnits: "", note: "" });

  const load = useCallback(async () => {
    const result = await api<Session | Receipt>(`/api/inbound/receipts/${receiptId}`);
    setData(result);
    if (result.kind === "SESSION") {
      setForm({
        supplierName: result.supplierName ?? "",
        supplierLotNumber: result.supplierLotNumber ?? "",
        expiryAt: dateInput(result.expiryAt),
        quantityUnits: result.quantityUnits?.toString() ?? "",
        note: result.note ?? "",
      });
    }
  }, [receiptId]);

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
      // The server may still have advanced the session; re-read so the screen is truthful.
      await load().catch(() => undefined);
    } finally {
      setPending(null);
    }
  }

  if (!data) {
    return (
      <>
        <h1 className="text-2xl font-bold">Receiving</h1>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        {!error && <SkeletonDetail />}
      </>
    );
  }

  if (data.kind === "RECEIPT") {
    const done = data.status === "COMPLETED";
    return (
      <>
        <h1 className="text-2xl font-bold">{done ? "Receipt completed" : "Receipt cancelled"}</h1>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
        <Card title={data.receiptNumber} action={<Pill tone={statusTone(data.status)}>{data.status}</Pill>}>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Detail label="Material" value={data.location?.materialName ?? "—"} />
            <Detail label="Location" value={`${data.location?.containerCode} · ${data.location?.qrZoneCode}`} />
            <Detail label="Supplier" value={data.supplierName ?? "—"} />
            <Detail label="Lot" value={data.supplierLotNumber ?? "—"} />
            <Detail label="Quantity" value={`${data.quantityUnits ?? 0} ${data.unit}`} />
            <Detail label="Expiry" value={dateInput(data.expiryAt) || "—"} />
          </dl>
          {done && (
            <p className="mt-4 rounded-lg bg-accent-soft px-3 py-2 text-xs text-accent">
              A QC order was raised for this lot. The stock stays on QC hold until it passes.
            </p>
          )}
        </Card>
        <Button variant="secondary" full onClick={() => router.push("/receiving")}>
          Back to receiving
        </Button>
      </>
    );
  }

  const session = data;
  const review = session.step === "REVIEW";

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{review ? "Step 3 — review" : "Step 2 — enter details"}</h1>
        <Pill tone="info">{session.step.replaceAll("_", " ")}</Pill>
      </div>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <Card title={`${session.location.containerCode} · ${session.location.qrZoneCode}`}>
        <p className="font-semibold">{session.location.materialName}</p>
        <p className="font-mono text-xs text-muted">{session.location.materialSku}</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Stat label="Capacity" value={session.location.capacityUnits} />
          <Stat label="Stored" value={session.location.currentUnits} />
          <Stat label="Free" value={session.location.remainingUnits} />
        </div>
        {session.location.existingLots.length > 0 && (
          <ul className="mt-3 space-y-1 text-xs text-muted">
            {session.location.existingLots.map((lot) => (
              <li key={lot.lotNumber} className="flex justify-between">
                <span className="font-mono">{lot.lotNumber}</span>
                <span>
                  {lot.quantityUnits} · {lot.status.replaceAll("_", " ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {review ? (
        <Card title="Confirm the delivery">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Detail label="Supplier" value={session.supplierName ?? "—"} />
            <Detail label="Lot" value={session.supplierLotNumber ?? "—"} />
            <Detail label="Quantity" value={`${session.quantityUnits ?? 0} ${session.unit}`} />
            <Detail label="Expiry" value={dateInput(session.expiryAt) || "—"} />
          </dl>
          {session.note && <p className="mt-3 text-sm text-muted">{session.note}</p>}
          <div className="mt-4 space-y-2">
            <Button
              full
              loading={pending === "confirm"}
              disabled={busy}
              onClick={() =>
                run("confirm", () =>
                  api(`/api/inbound/receipts/${session.id}/confirm`, {
                    method: "POST",
                    body: {},
                    idempotencyKey: newIdempotencyKey(),
                  }),
                )
              }
            >
              {busy ? "Confirming…" : "Confirm receipt"}
            </Button>
            <Button
              variant="secondary"
              full
              loading={pending === "back"}
              disabled={busy}
              onClick={() =>
                run("back", () =>
                  api(`/api/inbound/receipts/${session.id}/step`, {
                    method: "POST",
                    body: { step: "ENTER_DETAILS" },
                  }),
                )
              }
            >
              Back to details
            </Button>
          </div>
        </Card>
      ) : (
        <Card title="Delivery details">
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run("review", async () => {
                await api(`/api/inbound/receipts/${session.id}`, {
                  method: "PATCH",
                  body: {
                    supplierName: form.supplierName,
                    supplierLotNumber: form.supplierLotNumber,
                    expiryAt: form.expiryAt || null,
                    quantityUnits: form.quantityUnits ? Number(form.quantityUnits) : null,
                    note: form.note,
                  },
                });
                await api(`/api/inbound/receipts/${session.id}/validate`, { method: "POST", body: {} });
              });
            }}
          >
            <Field label="Supplier name">
              <input
                className={inputClass}
                value={form.supplierName}
                onChange={(event) => setForm({ ...form, supplierName: event.target.value })}
                maxLength={150}
                required
              />
            </Field>
            <Field label="Supplier lot number">
              <input
                className={`${inputClass} font-mono uppercase`}
                value={form.supplierLotNumber}
                onChange={(event) => setForm({ ...form, supplierLotNumber: event.target.value })}
                maxLength={60}
                required
              />
            </Field>
            <Field label="Expiry date">
              <input
                type="date"
                className={inputClass}
                value={form.expiryAt}
                onChange={(event) => setForm({ ...form, expiryAt: event.target.value })}
                required
              />
            </Field>
            <Field label={`Quantity (${session.unit})`} hint={`Free capacity: ${session.location.remainingUnits}`}>
              <input
                type="number"
                min={1}
                step={1}
                className={`${inputClass} tabular`}
                value={form.quantityUnits}
                onChange={(event) => setForm({ ...form, quantityUnits: event.target.value })}
                required
              />
            </Field>
            <Field label="Remark">
              <input
                className={inputClass}
                value={form.note}
                onChange={(event) => setForm({ ...form, note: event.target.value })}
                maxLength={500}
              />
            </Field>
            <Button type="submit" full loading={pending === "review"} disabled={busy}>
              {busy ? "Checking…" : "Continue to review"}
            </Button>
          </form>
        </Card>
      )}

      <Button
        variant="danger"
        full
        loading={pending === "cancel"}
        disabled={busy}
        onClick={() =>
          run("cancel", () =>
            api(`/api/inbound/receipts/${session.id}/cancel`, {
              method: "POST",
              body: { reason: "Cancelled by operator" },
            }),
          )
        }
      >
        Cancel this receipt
      </Button>
    </>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}
