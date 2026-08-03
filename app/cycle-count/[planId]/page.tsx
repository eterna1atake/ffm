"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { QrScanner } from "../../_components/QrScanner";
import { Button, Card, Empty, ErrorBanner, Pill, Stat, inputClass, statusTone } from "../../_components/ui";
import { api, newIdempotencyKey } from "../../_lib/api";

type Line = {
  id: string;
  lotId: string;
  lotNumber: string;
  systemUnits: number;
  countedUnits: number | null;
  varianceUnits: number;
  note: string | null;
  approvedBy: string | null;
  needsApproval: boolean;
};
type Task = {
  id: string;
  zoneId: string;
  qrZoneCode: string;
  containerCode: string;
  status: string;
  countedBy: string | null;
  lines: Line[];
};
type Plan = {
  id: string;
  planNumber: string;
  name: string;
  status: string;
  varianceThresholdUnits: number;
  pendingApprovals: { taskId: string; lineId: string; lotNumber: string; varianceUnits: number }[];
  tasks: Task[];
};

export default function CountPlanPage() {
  const { planId } = useParams<{ planId: string }>();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await api<Plan>(`/api/cycle-count/plans/${planId}`);
    setPlan(result);
    setCounts((current) => {
      const next = { ...current };
      for (const task of result.tasks) {
        for (const line of task.lines) {
          if (next[line.lotId] === undefined) next[line.lotId] = line.countedUnits?.toString() ?? "";
        }
      }
      return next;
    });
  }, [planId]);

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

  if (!plan) {
    return (
      <>
        <h1 className="text-2xl font-bold">Count plan</h1>
        <ErrorBanner error={error} onDismiss={() => setError(null)} />
      </>
    );
  }

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{plan.name}</h1>
          <p className="font-mono text-xs text-muted">{plan.planNumber}</p>
        </div>
        <Pill tone={statusTone(plan.status)}>{plan.status.replaceAll("_", " ")}</Pill>
      </div>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-3 gap-2">
        <Stat label="Zones" value={plan.tasks.length} />
        <Stat label="Counted" value={plan.tasks.filter((task) => task.status === "COUNTED").length} />
        <Stat
          label="Needs approval"
          value={plan.pendingApprovals.length}
          tone={plan.pendingApprovals.length ? "bad" : undefined}
        />
      </div>

      {plan.status !== "POSTED" && plan.status !== "CANCELLED" && (
        <Card title="Scan a zone to start counting">
          <QrScanner
            busy={busy}
            hint="Only zones that belong to this plan are accepted."
            onScan={(qrValue) =>
              run(() => api(`/api/cycle-count/plans/${plan.id}/start-zone`, { method: "POST", body: { qrValue } }))
            }
          />
        </Card>
      )}

      {plan.tasks.map((task) => (
        <Card
          key={task.id}
          title={`${task.containerCode} · ${task.qrZoneCode}`}
          action={<Pill tone={statusTone(task.status)}>{task.status.replaceAll("_", " ")}</Pill>}
        >
          {task.lines.length ? (
            <>
              <div className="divide-y divide-line">
                {task.lines.map((line) => (
                  <div key={line.id} className="space-y-2 py-3">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <div>
                        <p className="font-mono font-semibold">{line.lotNumber}</p>
                        <p className="text-xs text-muted">System: {line.systemUnits}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        {line.countedUnits !== null && (
                          <span
                            className={`tabular text-sm font-semibold ${
                              line.varianceUnits === 0
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-red-600 dark:text-red-400"
                            }`}
                          >
                            {line.varianceUnits > 0 ? `+${line.varianceUnits}` : line.varianceUnits}
                          </span>
                        )}
                        {line.needsApproval && <Pill tone="bad">Needs approval</Pill>}
                        {line.approvedBy && <Pill tone="good">Approved</Pill>}
                      </div>
                    </div>

                    {task.status === "IN_PROGRESS" && (
                      <div className="flex gap-2">
                        <input
                          type="number"
                          min={0}
                          placeholder="Counted"
                          className={`${inputClass} tabular`}
                          value={counts[line.lotId] ?? ""}
                          onChange={(event) => setCounts({ ...counts, [line.lotId]: event.target.value })}
                        />
                        <input
                          placeholder="Note"
                          className={inputClass}
                          value={notes[line.lotId] ?? ""}
                          onChange={(event) => setNotes({ ...notes, [line.lotId]: event.target.value })}
                        />
                      </div>
                    )}

                    {line.needsApproval && (
                      <Button
                        variant="secondary"
                        full
                        disabled={busy}
                        onClick={() =>
                          run(() =>
                            api(`/api/cycle-count/plans/${plan.id}/tasks/${task.id}/lines/${line.id}/approve`, {
                              method: "POST",
                              body: {},
                            }),
                          )
                        }
                      >
                        Approve variance (supervisor)
                      </Button>
                    )}
                  </div>
                ))}
              </div>

              {task.status === "IN_PROGRESS" && (
                <Button
                  full
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      api(`/api/cycle-count/plans/${plan.id}/tasks/${task.id}/count`, {
                        method: "POST",
                        body: {
                          counts: task.lines.map((line) => ({
                            lotId: line.lotId,
                            countedUnits: Number(counts[line.lotId] ?? 0),
                            note: notes[line.lotId] || null,
                          })),
                        },
                      }),
                    )
                  }
                >
                  Submit zone count
                </Button>
              )}
            </>
          ) : (
            <Empty>Scan this zone to load its lots.</Empty>
          )}
        </Card>
      ))}

      {plan.status === "REVIEW" && (
        <Button
          full
          disabled={busy || plan.pendingApprovals.length > 0}
          onClick={() =>
            run(() =>
              api(`/api/cycle-count/plans/${plan.id}/post`, {
                method: "POST",
                body: {},
                idempotencyKey: newIdempotencyKey(),
              }),
            )
          }
        >
          {plan.pendingApprovals.length ? "Approve variances first" : "Post adjustments and unblock zones"}
        </Button>
      )}

      {!["POSTED", "CANCELLED"].includes(plan.status) && (
        <Button
          variant="danger"
          full
          disabled={busy}
          onClick={() =>
            run(() =>
              api(`/api/cycle-count/plans/${plan.id}/cancel`, {
                method: "POST",
                body: { reason: "Cancelled by supervisor" },
              }),
            )
          }
        >
          Cancel plan — unblocks the zones
        </Button>
      )}
    </>
  );
}
