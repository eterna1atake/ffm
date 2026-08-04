"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Button,
  Card,
  Empty,
  ErrorBanner,
  Field,
  Pill,
  Row,
  Rows,
  SkeletonRows,
  inputClass,
  statusTone,
} from "../_components/ui";
import { api, newIdempotencyKey } from "../_lib/api";

type Material = { id: string; sku: string; name: string; displayUnit: string };
type Transfer = {
  id: string;
  transferNumber: string;
  status: string;
  materialName: string;
  quantityUnits: number;
  displayUnit: string;
  sourceZone: string | null;
  destinationZone: string | null;
  lotNumber: string | null;
  createdAt: string;
};

export default function StockTransfersPage() {
  const router = useRouter();
  const [materials, setMaterials] = useState<Material[]>([]);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [form, setForm] = useState({ materialId: "", quantityUnits: "", reasonCode: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Transfers may move any material, not only FEFO-ready stock, so this list
    // comes from the container overview rather than the pickable-material feed.
    Promise.all([
      api<{ containers: { materialId: string; materialSku: string; materialName: string; displayUnit: string }[] }>(
        "/api/containers/overview",
      ),
      api<{ items: Transfer[] }>("/api/stock-transfers"),
    ])
      .then(([overview, list]) => {
        setMaterials(
          overview.containers.map((container) => ({
            id: container.materialId,
            sku: container.materialSku,
            name: container.materialName,
            displayUnit: container.displayUnit,
          })),
        );
        setTransfers(list.items);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  }, []);

  return (
    <>
      <h1 className="text-2xl font-bold">Stock transfer</h1>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <Card title="New transfer">
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const result = await api<{ transfer: { id: string } }>("/api/stock-transfers", {
                method: "POST",
                body: {
                  materialId: form.materialId,
                  quantityUnits: Number(form.quantityUnits),
                  reasonCode: form.reasonCode || null,
                },
                idempotencyKey: newIdempotencyKey(),
              });
              router.push(`/stock-transfers/${result.transfer.id}`);
            } catch (caught) {
              setError(caught);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Material">
            <select
              className={inputClass}
              value={form.materialId}
              onChange={(event) => setForm({ ...form, materialId: event.target.value })}
              disabled={loading}
              required
            >
              <option value="">{loading ? "Loading materials…" : "Select a material…"}</option>
              {materials.map((material) => (
                <option key={material.id} value={material.id}>
                  {material.name} ({material.sku})
                </option>
              ))}
            </select>
          </Field>
          <Field label="Quantity">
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
          <Field label="Reason code">
            <input
              className={inputClass}
              placeholder="CONSOLIDATION"
              value={form.reasonCode}
              onChange={(event) => setForm({ ...form, reasonCode: event.target.value.toUpperCase() })}
            />
          </Field>
          <Button type="submit" full loading={busy} disabled={loading || !form.materialId || !form.quantityUnits}>
            {busy ? "Creating…" : "Create transfer"}
          </Button>
        </form>
      </Card>

      <Card title="Transfers">
        {loading ? (
          <SkeletonRows rows={4} />
        ) : (
          <Rows>
            {transfers.length ? (
              transfers.map((transfer) => (
                <Row key={transfer.id} onClick={() => router.push(`/stock-transfers/${transfer.id}`)}>
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{transfer.materialName}</p>
                    <p className="font-mono text-xs text-muted">
                      {transfer.transferNumber} · {transfer.sourceZone ?? "?"} → {transfer.destinationZone ?? "?"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tabular text-xs text-muted">
                      {transfer.quantityUnits} {transfer.displayUnit}
                    </span>
                    <Pill tone={statusTone(transfer.status)}>{transfer.status.replaceAll("_", " ")}</Pill>
                  </div>
                </Row>
              ))
            ) : (
              <Empty>No transfers yet.</Empty>
            )}
          </Rows>
        )}
      </Card>
    </>
  );
}
