"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { QrScanner } from "../_components/QrScanner";
import { Button, Card, Empty, ErrorBanner, Pill, Row, Rows, Skeleton, SkeletonRows, statusTone } from "../_components/ui";
import { api } from "../_lib/api";

type Active = { active: boolean; session: { id: string; location: { containerCode: string; qrZoneCode: string } } | null };
type Receipts = {
  items: {
    id: string;
    receiptNumber: string;
    status: string;
    supplierName: string | null;
    supplierLotNumber: string | null;
    quantityUnits: number | null;
    unit: string;
    receivedAt: string;
    location: { containerCode: string; qrZoneCode: string; materialName: string };
  }[];
};

export default function ReceivingPage() {
  const router = useRouter();
  const [active, setActive] = useState<Active | null>(null);
  const [receipts, setReceipts] = useState<Receipts | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = () =>
    Promise.all([api<Active>("/api/inbound/receipts/active"), api<Receipts>("/api/inbound/receipts?limit=25")])
      .then(([a, r]) => {
        setActive(a);
        setReceipts(r);
      })
      .catch(setError);

  useEffect(() => {
    void refresh().finally(() => setLoading(false));
  }, []);

  async function startSession(qrValue: string) {
    setBusy(true);
    setError(null);
    try {
      const session = await api<{ id: string }>("/api/inbound/receipts", {
        method: "POST",
        body: { qrValue },
      });
      router.push(`/receiving/${session.id}`);
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="text-2xl font-bold">Receiving</h1>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {loading ? (
        <Card title="Receiving">
          <div className="space-y-3">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-11 w-full" />
          </div>
        </Card>
      ) : active?.active && active.session ? (
        <Card title="Session in progress">
          <p className="text-sm">
            You have an open receiving session at{" "}
            <span className="font-semibold">
              {active.session.location.containerCode} · {active.session.location.qrZoneCode}
            </span>
            . Finish or cancel it before starting another.
          </p>
          <div className="mt-3">
            <Button full onClick={() => router.push(`/receiving/${active.session!.id}`)}>
              Continue session
            </Button>
          </div>
        </Card>
      ) : (
        <Card title="Step 1 — scan the location">
          <QrScanner onScan={startSession} busy={busy} hint="Scan the zone where the delivery will be stored." />
        </Card>
      )}

      <Card title="Recent receipts">
        {loading ? (
          <SkeletonRows rows={4} />
        ) : (
          <Rows>
            {receipts?.items.length ? (
              receipts.items.map((receipt) => (
                <Row key={receipt.id} onClick={() => router.push(`/receiving/${receipt.id}`)}>
                  <div>
                    <p className="font-semibold">{receipt.location?.materialName ?? "—"}</p>
                    <p className="font-mono text-xs text-muted">
                      {receipt.receiptNumber} · {receipt.supplierLotNumber ?? "no lot"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="tabular text-xs text-muted">
                      {receipt.quantityUnits ?? 0} {receipt.unit}
                    </span>
                    <Pill tone={statusTone(receipt.status)}>{receipt.status}</Pill>
                  </div>
                </Row>
              ))
            ) : (
              <Empty>No receipts yet.</Empty>
            )}
          </Rows>
        )}
      </Card>
    </>
  );
}
