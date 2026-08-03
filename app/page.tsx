"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "./_lib/api";
import { Card, Empty, ErrorBanner, Pill, Row, Rows, Stat, statusTone } from "./_components/ui";

type Overview = {
  containers: {
    containerCode: string;
    materialSku: string;
    materialName: string;
    displayUnit: string;
    onHandUnits: number;
    availableToPickUnits: number;
    pendingQcLots: number;
    expiringSoonLots: number;
    expiredLots: number;
  }[];
};
type QcList = { items: { id: string; qcNumber: string; status: string; materialName: string; lotNumber: string }[] };
type PickList = {
  items: {
    id: string;
    pickNumber: string;
    status: string;
    materialName: string;
    requestedUnits: number;
    pickedUnits: number;
    displayUnit: string;
  }[];
};
type Expiry = { totals: { lots: number; expiredUnits: number; expiringSoonUnits: number } };

export default function DashboardPage() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [qc, setQc] = useState<QcList | null>(null);
  const [picks, setPicks] = useState<PickList | null>(null);
  const [expiry, setExpiry] = useState<Expiry | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    Promise.all([
      api<Overview>("/api/containers/overview"),
      api<QcList>("/api/quality-control/orders?view=PENDING"),
      api<PickList>("/api/picks?scope=OPEN"),
      api<Expiry>("/api/reports/expiry"),
    ])
      .then(([o, q, p, e]) => {
        setOverview(o);
        setQc(q);
        setPicks(p);
        setExpiry(e);
      })
      .catch(setError);
  }, []);

  const onHand = overview?.containers.reduce((sum, item) => sum + item.onHandUnits, 0) ?? 0;
  const pickable = overview?.containers.reduce((sum, item) => sum + item.availableToPickUnits, 0) ?? 0;

  return (
    <>
      <h1 className="text-2xl font-bold">Warehouse dashboard</h1>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="On hand" value={onHand} />
        <Stat label="FEFO ready" value={pickable} />
        <Stat label="Awaiting QC" value={qc?.items.length ?? 0} />
        <Stat label="Expired units" value={expiry?.totals.expiredUnits ?? 0} tone="bad" />
      </div>

      <Card
        title="Containers"
        action={
          <Link href="/containers" className="text-xs font-semibold text-accent">
            View all
          </Link>
        }
      >
        <Rows>
          {overview?.containers.length ? (
            overview.containers.map((container) => (
              <Row key={container.containerCode}>
                <div>
                  <p className="font-semibold">{container.materialName}</p>
                  <p className="text-xs text-muted">
                    {container.containerCode} · {container.onHandUnits} {container.displayUnit} on hand
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {container.expiredLots > 0 && <Pill tone="bad">{container.expiredLots} expired</Pill>}
                  {container.expiringSoonLots > 0 && <Pill tone="warn">{container.expiringSoonLots} soon</Pill>}
                  {container.pendingQcLots > 0 && <Pill tone="info">{container.pendingQcLots} QC</Pill>}
                  <span className="tabular text-sm font-semibold">{container.availableToPickUnits}</span>
                </div>
              </Row>
            ))
          ) : (
            <Empty>No stock yet. Start with a receiving session.</Empty>
          )}
        </Rows>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="QC queue"
          action={
            <Link href="/quality-control" className="text-xs font-semibold text-accent">
              Open
            </Link>
          }
        >
          <Rows>
            {qc?.items.length ? (
              qc.items.slice(0, 6).map((order) => (
                <Row key={order.id}>
                  <div>
                    <p className="font-semibold">{order.materialName}</p>
                    <p className="font-mono text-xs text-muted">
                      {order.qcNumber} · {order.lotNumber}
                    </p>
                  </div>
                  <Pill tone={statusTone(order.status)}>{order.status.replaceAll("_", " ")}</Pill>
                </Row>
              ))
            ) : (
              <Empty>Nothing waiting for inspection.</Empty>
            )}
          </Rows>
        </Card>

        <Card
          title="Open picks"
          action={
            <Link href="/picking" className="text-xs font-semibold text-accent">
              Open
            </Link>
          }
        >
          <Rows>
            {picks?.items.length ? (
              picks.items.slice(0, 6).map((pick) => (
                <Row key={pick.id}>
                  <div>
                    <p className="font-semibold">{pick.materialName}</p>
                    <p className="font-mono text-xs text-muted">{pick.pickNumber}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="tabular text-xs text-muted">
                      {pick.pickedUnits}/{pick.requestedUnits} {pick.displayUnit}
                    </span>
                    <Pill tone={statusTone(pick.status)}>{pick.status.replaceAll("_", " ")}</Pill>
                  </div>
                </Row>
              ))
            ) : (
              <Empty>No open pick orders.</Empty>
            )}
          </Rows>
        </Card>
      </div>
    </>
  );
}
