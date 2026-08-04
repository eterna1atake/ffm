"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Card, Empty, ErrorBanner, Pill, Row, Rows, SkeletonRows } from "../_components/ui";
import { api } from "../_lib/api";

type Container = {
  containerId: string;
  containerCode: string;
  materialSku: string;
  materialName: string;
  displayUnit: string;
  onHandUnits: number;
  reservedUnits: number;
  availableToPickUnits: number;
  occupiedZones: number;
  lotCount: number;
  expiringSoonLots: number;
  expiredLots: number;
  pendingQcLots: number;
};

export default function ContainersPage() {
  const router = useRouter();
  const [containers, setContainers] = useState<Container[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ containers: Container[] }>("/api/containers/overview")
      .then((result) => setContainers(result.containers))
      .catch(setError)
      .finally(() => setLoading(false));
  }, []);

  return (
    <>
      <h1 className="text-2xl font-bold">Containers</h1>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <Card title="Overview">
        {loading ? (
          <SkeletonRows rows={5} />
        ) : (
          <Rows>
            {containers.length ? (
              containers.map((container) => (
                <Row key={container.containerId} onClick={() => router.push(`/containers/${container.containerCode}`)}>
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{container.materialName}</p>
                    <p className="font-mono text-xs text-muted">
                      {container.containerCode} · {container.lotCount} lot(s) in {container.occupiedZones} zone(s)
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {container.expiredLots > 0 && <Pill tone="bad">{container.expiredLots} expired</Pill>}
                    {container.expiringSoonLots > 0 && <Pill tone="warn">{container.expiringSoonLots} soon</Pill>}
                    {container.pendingQcLots > 0 && <Pill tone="info">{container.pendingQcLots} QC</Pill>}
                    <span className="tabular text-xs text-muted">
                      {container.availableToPickUnits}/{container.onHandUnits} {container.displayUnit}
                    </span>
                  </div>
                </Row>
              ))
            ) : (
              <Empty>No containers configured.</Empty>
            )}
          </Rows>
        )}
      </Card>
    </>
  );
}
