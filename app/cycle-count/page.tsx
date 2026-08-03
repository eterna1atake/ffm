"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card, Empty, ErrorBanner, Field, Pill, Row, Rows, inputClass, statusTone } from "../_components/ui";
import { api, newIdempotencyKey } from "../_lib/api";

type Zone = { zoneId: string; qrZoneCode: string; containerCode: string; onHandUnits: number };
type Plan = {
  id: string;
  planNumber: string;
  name: string;
  status: string;
  scheduledAt: string;
  taskCount: number;
  countedTaskCount: number;
  varianceThresholdUnits: number;
};

export default function CycleCountPage() {
  const router = useRouter();
  const [zones, setZones] = useState<Zone[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [form, setForm] = useState({ name: "", scheduledAt: "", threshold: "0" });
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([
      api<{ containers: { containerCode: string }[] }>("/api/containers/overview"),
      api<{ items: Plan[] }>("/api/cycle-count/plans"),
    ])
      .then(async ([overview, list]) => {
        setPlans(list.items);
        // Zone list comes from each container's detail, which is also where the
        // system quantity the counter is measured against lives.
        const details = await Promise.all(
          overview.containers.map((container) =>
            api<{ zones: { zoneId: string; qrZoneCode: string; onHandUnits: number }[] }>(
              `/api/containers/${container.containerCode}/inventory`,
            ).then((detail) =>
              detail.zones.map((zone) => ({ ...zone, containerCode: container.containerCode })),
            ),
          ),
        );
        setZones(details.flat());
      })
      .catch(setError);
  }, []);

  return (
    <>
      <h1 className="text-2xl font-bold">Cycle count</h1>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <Card title="Plan a count">
        <form
          className="space-y-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setBusy(true);
            setError(null);
            try {
              const result = await api<{ plan: { id: string } }>("/api/cycle-count/plans", {
                method: "POST",
                body: {
                  name: form.name,
                  zoneIds: selected,
                  scheduledAt: new Date(`${form.scheduledAt}T00:00:00.000Z`).toISOString(),
                  varianceThresholdUnits: Number(form.threshold),
                },
                idempotencyKey: newIdempotencyKey(),
              });
              router.push(`/cycle-count/${result.plan.id}`);
            } catch (caught) {
              setError(caught);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Field label="Plan name">
            <input
              className={inputClass}
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              required
            />
          </Field>
          <div className="grid gap-3 lg:grid-cols-2">
            <Field label="Scheduled date">
              <input
                type="date"
                className={inputClass}
                value={form.scheduledAt}
                onChange={(event) => setForm({ ...form, scheduledAt: event.target.value })}
                required
              />
            </Field>
            <Field label="Variance threshold" hint="Above this, a supervisor must approve before posting.">
              <input
                type="number"
                min={0}
                className={`${inputClass} tabular`}
                value={form.threshold}
                onChange={(event) => setForm({ ...form, threshold: event.target.value })}
              />
            </Field>
          </div>

          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
              Zones to count — they are blocked while the count runs
            </p>
            <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {zones.map((zone) => {
                const checked = selected.includes(zone.zoneId);
                return (
                  <button
                    key={zone.zoneId}
                    type="button"
                    onClick={() =>
                      setSelected(checked ? selected.filter((id) => id !== zone.zoneId) : [...selected, zone.zoneId])
                    }
                    className={`min-h-11 rounded-lg px-2 text-xs font-semibold ${
                      checked ? "bg-accent text-white" : "bg-surface-muted text-muted"
                    }`}
                  >
                    {zone.containerCode} · {zone.qrZoneCode}
                    <span className="block text-[10px] opacity-70">{zone.onHandUnits} units</span>
                  </button>
                );
              })}
            </div>
          </div>

          <Button type="submit" full disabled={busy || !selected.length || !form.name}>
            {busy ? "Creating…" : "Create plan (supervisor)"}
          </Button>
        </form>
      </Card>

      <Card title="Count plans">
        <Rows>
          {plans.length ? (
            plans.map((plan) => (
              <Row key={plan.id} onClick={() => router.push(`/cycle-count/${plan.id}`)}>
                <div className="min-w-0">
                  <p className="truncate font-semibold">{plan.name}</p>
                  <p className="font-mono text-xs text-muted">
                    {plan.planNumber} · {plan.scheduledAt.slice(0, 10)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="tabular text-xs text-muted">
                    {plan.countedTaskCount}/{plan.taskCount} zones
                  </span>
                  <Pill tone={statusTone(plan.status)}>{plan.status.replaceAll("_", " ")}</Pill>
                </div>
              </Row>
            ))
          ) : (
            <Empty>No count plans.</Empty>
          )}
        </Rows>
      </Card>
    </>
  );
}
