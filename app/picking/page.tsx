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

type Material = { id: string; sku: string; name: string; displayUnit: string; availableUnits: number; label: string };
type Pick = {
  id: string;
  pickNumber: string;
  status: string;
  materialName: string;
  requestedUnits: number;
  pickedUnits: number;
  shortageUnits: number;
  displayUnit: string;
  createdAt: string;
};

export default function PickingPage() {
  const router = useRouter();
  const [materials, setMaterials] = useState<Material[]>([]);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [form, setForm] = useState({ materialId: "", requestedUnits: "", note: "" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const refresh = () =>
    Promise.all([api<{ items: Material[] }>("/api/picks/materials"), api<{ items: Pick[] }>("/api/picks")])
      .then(([m, p]) => {
        setMaterials(m.items);
        setPicks(p.items);
      })
      .catch(setError);

  useEffect(() => {
    // Only the first load blanks the screen; a refresh after a mutation keeps
    // the current rows on screen instead of flashing skeletons.
    void refresh().finally(() => setLoading(false));
  }, []);

  const selected = materials.find((material) => material.id === form.materialId);

  return (
    <>
      <h1 className="text-2xl font-bold">FEFO picking</h1>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <Card title="Request a pick">
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const result = await api<{ pick: { id: string } }>("/api/picks", {
                method: "POST",
                body: {
                  materialId: form.materialId,
                  requestedUnits: Number(form.requestedUnits),
                  note: form.note || null,
                },
                idempotencyKey: newIdempotencyKey(),
              });
              router.push(`/picking/${result.pick.id}`);
            } catch (caught) {
              setError(caught);
              await refresh();
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Material" hint="Only materials with QC-approved stock are listed.">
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
                  {material.label}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Quantity"
            hint={selected ? `Available to pick: ${selected.availableUnits} ${selected.displayUnit}` : undefined}
          >
            <input
              type="number"
              min={1}
              step={1}
              max={selected?.availableUnits}
              className={`${inputClass} tabular`}
              value={form.requestedUnits}
              onChange={(event) => setForm({ ...form, requestedUnits: event.target.value })}
              required
            />
          </Field>
          <Field label="Note">
            <input
              className={inputClass}
              value={form.note}
              onChange={(event) => setForm({ ...form, note: event.target.value })}
              maxLength={500}
            />
          </Field>
          <Button type="submit" full loading={busy} disabled={!form.materialId || !form.requestedUnits}>
            {busy ? "Planning…" : "Create pick and plan FEFO"}
          </Button>
        </form>
      </Card>

      <Card title="Pick orders">
        {loading ? (
          <SkeletonRows rows={4} />
        ) : (
          <Rows>
            {picks.length ? (
              picks.map((pick) => (
                <Row key={pick.id} onClick={() => router.push(`/picking/${pick.id}`)}>
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{pick.materialName}</p>
                    <p className="font-mono text-xs text-muted">{pick.pickNumber}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tabular text-xs text-muted">
                      {pick.pickedUnits}/{pick.requestedUnits} {pick.displayUnit}
                    </span>
                    {pick.shortageUnits > 0 && <Pill tone="warn">-{pick.shortageUnits}</Pill>}
                    <Pill tone={statusTone(pick.status)}>{pick.status.replaceAll("_", " ")}</Pill>
                  </div>
                </Row>
              ))
            ) : (
              <Empty>No pick orders yet.</Empty>
            )}
          </Rows>
        )}
      </Card>
    </>
  );
}
