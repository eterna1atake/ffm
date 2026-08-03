"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button, Card, Empty, ErrorBanner, ExpiryBadge, Pill, Stat, statusTone } from "../../_components/ui";
import { api } from "../../_lib/api";

type Batch = {
  id: string;
  batchNumber: string;
  productSku: string;
  productName: string;
  plannedUnits: number;
  status: string;
  scheduledAt: string;
  bom: { materialId: string; unitsPerBatch: number; requiredUnits: number }[];
  issues: {
    id: string;
    materialId: string;
    requiredUnits: number;
    issuedUnits: number;
    outstandingUnits: number;
    status: string;
    pickOrderId: string | null;
  }[];
};
type Trace = {
  materials: {
    materialSku: string;
    materialName: string;
    requiredUnits: number;
    issuedUnits: number;
    issueStatus: string;
    pickNumber: string | null;
    pickOrderId: string | null;
    lots: {
      lotNumber: string;
      supplierName: string | null;
      expiryAt: string;
      expiryState: string;
      pickedUnits: number;
      location: string;
      confirmedAt: string | null;
    }[];
  }[];
};

export default function BatchDetailPage() {
  const { batchId } = useParams<{ batchId: string }>();
  const [batch, setBatch] = useState<Batch | null>(null);
  const [trace, setTrace] = useState<Trace | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [detail, traceability] = await Promise.all([
      api<Batch>(`/api/production/batches/${batchId}`),
      api<Trace>(`/api/production/batches/${batchId}/traceability`),
    ]);
    setBatch(detail);
    setTrace(traceability);
  }, [batchId]);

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

  if (!batch) {
    return (
      <>
        <h1 className="text-2xl font-bold">Batch</h1>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
      </>
    );
  }

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{batch.productName}</h1>
          <p className="font-mono text-xs text-muted">
            {batch.batchNumber} · {batch.productSku}
          </p>
        </div>
        <Pill tone={statusTone(batch.status)}>{batch.status.replaceAll("_", " ")}</Pill>
      </div>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-3 gap-2">
        <Stat label="Planned output" value={batch.plannedUnits} />
        <Stat label="BOM lines" value={batch.bom.length} />
        <Stat label="Scheduled" value={batch.scheduledAt.slice(0, 10)} />
      </div>

      {batch.status === "PLANNED" && (
        <Button
          full
          disabled={busy}
          onClick={() => run(() => api(`/api/production/batches/${batch.id}/issue-materials`, { method: "POST", body: {} }))}
        >
          Explode BOM into pick orders
        </Button>
      )}

      <Card title="Material issues">
        {batch.issues.length ? (
          <div className="divide-y divide-line">
            {batch.issues.map((issue) => (
              <div key={issue.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold">{issue.materialId}</p>
                  <p className="text-xs text-muted">
                    {issue.issuedUnits}/{issue.requiredUnits} issued
                    {issue.outstandingUnits > 0 ? ` · ${issue.outstandingUnits} outstanding` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {issue.pickOrderId && (
                    <Link href={`/picking/${issue.pickOrderId}`} className="text-xs font-semibold text-accent">
                      Open pick
                    </Link>
                  )}
                  <Pill tone={statusTone(issue.status)}>{issue.status.replaceAll("_", " ")}</Pill>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <Empty>No material issues yet — explode the BOM first.</Empty>
        )}
      </Card>

      <Card title="Traceability — lots consumed">
        {trace?.materials.length ? (
          <div className="space-y-4">
            {trace.materials.map((material) => (
              <div key={material.materialSku}>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm font-semibold">{material.materialName}</p>
                  <span className="tabular text-xs text-muted">
                    {material.issuedUnits}/{material.requiredUnits} · {material.pickNumber ?? "no pick"}
                  </span>
                </div>
                {material.lots.length ? (
                  <ul className="mt-2 divide-y divide-line">
                    {material.lots.map((lot, index) => (
                      <li key={`${lot.lotNumber}-${index}`} className="flex items-center justify-between gap-3 py-2 text-xs">
                        <div>
                          <p className="font-mono font-semibold">{lot.lotNumber}</p>
                          <p className="text-muted">
                            {lot.location} · {lot.supplierName ?? "unknown supplier"}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <ExpiryBadge state={lot.expiryState} />
                          <span className="tabular font-semibold">{lot.pickedUnits}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-muted">Nothing issued yet.</p>
                )}
              </div>
            ))}
          </div>
        ) : (
          <Empty>No traceability data yet.</Empty>
        )}
      </Card>

      {batch.status === "IN_PROGRESS" && (
        <Button
          full
          disabled={busy}
          onClick={() => run(() => api(`/api/production/batches/${batch.id}/complete`, { method: "POST", body: {} }))}
        >
          Complete batch
        </Button>
      )}
      {!["COMPLETED", "CANCELLED"].includes(batch.status) && (
        <Button
          variant="danger"
          full
          disabled={busy}
          onClick={() =>
            run(() =>
              api(`/api/production/batches/${batch.id}/cancel`, {
                method: "POST",
                body: { reason: "Cancelled by supervisor" },
              }),
            )
          }
        >
          Cancel batch
        </Button>
      )}
    </>
  );
}
