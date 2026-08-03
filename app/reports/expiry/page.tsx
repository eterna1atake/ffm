"use client";

import { useEffect, useState } from "react";
import { Card, Empty, ErrorBanner, ExpiryBadge, Pill, Stat, statusTone } from "../../_components/ui";
import { api } from "../../_lib/api";

type Row = {
  lotId: string;
  lotNumber: string;
  materialSku: string;
  materialName: string;
  containerCode: string;
  qrZoneCode: string;
  onHandUnits: number;
  reservedUnits: number;
  status: string;
  expiryState: string;
  daysUntilExpiry: number;
  effectiveExpiry: string;
  ineligibleReason: string | null;
};
type Dashboard = {
  generatedAt: string;
  expired: Row[];
  expiringToday: Row[];
  expiringSoon: Row[];
  blocked: Row[];
  totals: { lots: number; expiredUnits: number; expiringSoonUnits: number };
};

function Section({ title, rows, tone }: { title: string; rows: Row[]; tone?: "bad" | "warn" }) {
  return (
    <Card title={`${title} — ${rows.length}`}>
      {rows.length ? (
        <div className="divide-y divide-line">
          {rows.map((row) => (
            <div key={`${row.lotId}-${row.qrZoneCode}`} className="flex items-center justify-between gap-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="truncate font-semibold">{row.materialName}</p>
                <p className="font-mono text-xs text-muted">
                  {row.lotNumber} · {row.containerCode}/{row.qrZoneCode} · {row.effectiveExpiry.slice(0, 10)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className={`tabular text-xs ${tone === "bad" ? "text-red-600 dark:text-red-400" : "text-muted"}`}>
                  {row.onHandUnits}
                </span>
                <ExpiryBadge state={row.expiryState} days={row.daysUntilExpiry} />
                <Pill tone={statusTone(row.status)}>{row.status.replaceAll("_", " ")}</Pill>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty>Nothing here — good.</Empty>
      )}
    </Card>
  );
}

export default function ExpiryReportPage() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api<Dashboard>("/api/reports/expiry").then(setData).catch(setError);
  }, []);

  return (
    <>
      <h1 className="text-2xl font-bold">Expiry report</h1>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-3 gap-2">
        <Stat label="Lots tracked" value={data?.totals.lots ?? 0} />
        <Stat label="Expired units" value={data?.totals.expiredUnits ?? 0} tone="bad" />
        <Stat label="Expiring soon" value={data?.totals.expiringSoonUnits ?? 0} />
      </div>

      <Section title="Expired" rows={data?.expired ?? []} tone="bad" />
      <Section title="Expiring today" rows={data?.expiringToday ?? []} tone="bad" />
      <Section title="Expiring within 14 days" rows={data?.expiringSoon ?? []} tone="warn" />
      <Section title="Blocked from picking" rows={data?.blocked ?? []} />

      {data && <p className="text-center text-xs text-muted">Generated {new Date(data.generatedAt).toLocaleString()}</p>}
    </>
  );
}
