"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card, Empty, ErrorBanner, Field, Pill, Row, Rows, inputClass, statusTone } from "../_components/ui";
import { api, newIdempotencyKey } from "../_lib/api";

type Material = { materialId: string; materialSku: string; materialName: string; displayUnit: string };
type Batch = {
  id: string;
  batchNumber: string;
  productSku: string;
  productName: string;
  plannedUnits: number;
  status: string;
  scheduledAt: string;
  issueCount: number;
  issuedCount: number;
};
type BomRow = { materialId: string; unitsPerProducedUnit: string };

export default function ProductionPage() {
  const router = useRouter();
  const [materials, setMaterials] = useState<Material[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [form, setForm] = useState({ productSku: "", productName: "", plannedUnits: "", scheduledAt: "" });
  const [bom, setBom] = useState<BomRow[]>([{ materialId: "", unitsPerProducedUnit: "" }]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      api<{ containers: Material[] }>("/api/containers/overview"),
      api<{ items: Batch[] }>("/api/production/batches"),
    ])
      .then(([overview, list]) => {
        setMaterials(overview.containers);
        setBatches(list.items);
      })
      .catch(setError);
  }, []);

  return (
    <>
      <h1 className="text-2xl font-bold">Production batches</h1>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <Card title="Plan a batch">
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const result = await api<{ batch: { id: string } }>("/api/production/batches", {
                method: "POST",
                body: {
                  productSku: form.productSku,
                  productName: form.productName,
                  plannedUnits: Number(form.plannedUnits),
                  scheduledAt: new Date(`${form.scheduledAt}T00:00:00.000Z`).toISOString(),
                  bom: bom
                    .filter((row) => row.materialId && row.unitsPerProducedUnit)
                    .map((row) => ({
                      materialId: row.materialId,
                      unitsPerProducedUnit: Number(row.unitsPerProducedUnit),
                    })),
                },
                idempotencyKey: newIdempotencyKey(),
              });
              router.push(`/production/${result.batch.id}`);
            } catch (caught) {
              setError(caught);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="grid gap-3 lg:grid-cols-2">
            <Field label="Finished goods SKU">
              <input
                className={`${inputClass} font-mono uppercase`}
                value={form.productSku}
                onChange={(event) => setForm({ ...form, productSku: event.target.value })}
                required
              />
            </Field>
            <Field label="Product name">
              <input
                className={inputClass}
                value={form.productName}
                onChange={(event) => setForm({ ...form, productName: event.target.value })}
                required
              />
            </Field>
            <Field label="Planned output (units)">
              <input
                type="number"
                min={1}
                className={`${inputClass} tabular`}
                value={form.plannedUnits}
                onChange={(event) => setForm({ ...form, plannedUnits: event.target.value })}
                required
              />
            </Field>
            <Field label="Scheduled date">
              <input
                type="date"
                className={inputClass}
                value={form.scheduledAt}
                onChange={(event) => setForm({ ...form, scheduledAt: event.target.value })}
                required
              />
            </Field>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted">
              Bill of materials — raw units per produced unit
            </p>
            {bom.map((row, index) => (
              <div key={index} className="flex gap-2">
                <select
                  className={inputClass}
                  value={row.materialId}
                  onChange={(event) => {
                    const next = [...bom];
                    next[index] = { ...row, materialId: event.target.value };
                    setBom(next);
                  }}
                >
                  <option value="">Material…</option>
                  {materials.map((material) => (
                    <option key={material.materialId} value={material.materialId}>
                      {material.materialName}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.0001"
                  min="0.0001"
                  placeholder="0.2"
                  className={`${inputClass} tabular max-w-32`}
                  value={row.unitsPerProducedUnit}
                  onChange={(event) => {
                    const next = [...bom];
                    next[index] = { ...row, unitsPerProducedUnit: event.target.value };
                    setBom(next);
                  }}
                />
              </div>
            ))}
            <Button variant="ghost" onClick={() => setBom([...bom, { materialId: "", unitsPerProducedUnit: "" }])}>
              + Add material
            </Button>
          </div>

          <Button type="submit" full disabled={busy}>
            {busy ? "Planning…" : "Create batch (supervisor)"}
          </Button>
        </form>
      </Card>

      <Card title="Batches">
        <Rows>
          {batches.length ? (
            batches.map((batch) => (
              <Row key={batch.id} onClick={() => router.push(`/production/${batch.id}`)}>
                <div className="min-w-0">
                  <p className="truncate font-semibold">{batch.productName}</p>
                  <p className="font-mono text-xs text-muted">
                    {batch.batchNumber} · {batch.plannedUnits} units · {batch.scheduledAt.slice(0, 10)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="tabular text-xs text-muted">
                    {batch.issuedCount}/{batch.issueCount} issued
                  </span>
                  <Pill tone={statusTone(batch.status)}>{batch.status.replaceAll("_", " ")}</Pill>
                </div>
              </Row>
            ))
          ) : (
            <Empty>No batches planned.</Empty>
          )}
        </Rows>
      </Card>
    </>
  );
}
