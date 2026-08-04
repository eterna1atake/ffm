"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Card,
  Empty,
  ErrorBanner,
  ExpiryBadge,
  Pill,
  Skeleton,
  SkeletonRows,
  Stat,
  statusTone,
} from "../../_components/ui";
import { api } from "../../_lib/api";

type Lot = {
  stockLineId: string;
  lotNumber: string;
  onHandUnits: number;
  reservedUnits: number;
  availableUnits: number;
  status: string;
  qcStatus: string;
  expiryState: string;
  daysUntilExpiry: number;
  effectiveExpiry: string;
  fefoEligible: boolean;
  ineligibleReason: string | null;
};
type Zone = {
  zoneId: string;
  qrZoneCode: string;
  capacityUnits: number;
  onHandUnits: number;
  remainingUnits: number;
  utilizationPercentage: number;
  isBlocked: boolean;
  lots: Lot[];
};
type Detail = {
  container: { code: string; materialName: string; materialSku: string; displayUnit: string };
  zones: Zone[];
};

export default function ContainerDetailPage() {
  const { containerId } = useParams<{ containerId: string }>();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [onlyEligible, setOnlyEligible] = useState(false);

  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<Detail>(`/api/containers/${containerId}/inventory`)
      .then(setDetail)
      .catch(setError)
      .finally(() => setLoading(false));
  }, [containerId]);

  return (
    <>
      <div>
        <h1 className="text-2xl font-bold">{detail?.container.materialName ?? containerId}</h1>
        {loading ? (
          <Skeleton className="mt-1 h-3 w-40" />
        ) : (
          <p className="font-mono text-xs text-muted">
            {detail?.container.code} · {detail?.container.materialSku}
          </p>
        )}
      </div>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={onlyEligible} onChange={(event) => setOnlyEligible(event.target.checked)} />
        Show FEFO-eligible lots only
      </label>

      {loading ? (
        <Card title="Zones">
          <SkeletonRows rows={3} />
        </Card>
      ) : detail?.zones.length ? (
        detail.zones.map((zone) => {
          const lots = onlyEligible ? zone.lots.filter((lot) => lot.fefoEligible) : zone.lots;
          return (
            <Card
              key={zone.zoneId}
              title={`Zone ${zone.qrZoneCode.replace(/^Z/, "")}`}
              action={zone.isBlocked ? <Pill tone="bad">Blocked</Pill> : <Pill tone="neutral">{zone.utilizationPercentage}%</Pill>}
            >
              <div className="grid grid-cols-3 gap-2">
                <Stat label="Capacity" value={zone.capacityUnits} />
                <Stat label="Stored" value={zone.onHandUnits} />
                <Stat label="Free" value={zone.remainingUnits} />
              </div>

              <div className="mt-3 divide-y divide-line">
                {lots.length ? (
                  lots.map((lot) => (
                    <div key={lot.stockLineId} className="flex items-center justify-between gap-3 py-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-mono font-semibold">{lot.lotNumber}</p>
                        <p className="text-xs text-muted">
                          {lot.effectiveExpiry.slice(0, 10)}
                          {lot.ineligibleReason ? ` · ${lot.ineligibleReason.replaceAll("_", " ").toLowerCase()}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="tabular text-xs text-muted">
                          {lot.availableUnits}/{lot.onHandUnits}
                        </span>
                        <ExpiryBadge state={lot.expiryState} days={lot.daysUntilExpiry} />
                        <Pill tone={statusTone(lot.status)}>{lot.status.replaceAll("_", " ")}</Pill>
                      </div>
                    </div>
                  ))
                ) : (
                  <Empty>No lots in this zone.</Empty>
                )}
              </div>
            </Card>
          );
        })
      ) : (
        <Card title="Zones">
          <Empty>This container is empty.</Empty>
        </Card>
      )}
    </>
  );
}
