"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Card,
  Empty,
  ErrorBanner,
  ExpiryBadge,
  Pill,
  Row,
  Rows,
  SkeletonRows,
  inputClass,
  statusTone,
} from "../_components/ui";
import { api } from "../_lib/api";

const VIEWS = ["ALL", "PENDING", "PASSED", "REJECTED", "EXPIRED"] as const;

type Item = {
  id: string;
  qcNumber: string;
  status: string;
  materialName: string;
  materialSku: string;
  lotNumber: string;
  onHandUnits: number;
  displayUnit: string;
  containerCode: string | null;
  zoneNumber: number | null;
  expiryState: string;
  daysUntilExpiry: number;
  assignedTo: string | null;
  returnStatus: string | null;
};

export default function QualityControlPage() {
  const router = useRouter();
  const [view, setView] = useState<(typeof VIEWS)[number]>("ALL");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [settledQuery, setSettledQuery] = useState<string | null>(null);

  const params = new URLSearchParams({ view });
  if (search.trim()) params.set("search", search.trim());
  const query = params.toString();
  // Derived rather than a flag: changing view or search makes the shown list
  // stale in the same render, so the skeleton appears without an extra setState.
  const loading = settledQuery !== query;

  useEffect(() => {
    api<{ items: Item[] }>(`/api/quality-control/orders?${query}`)
      .then((result) => setItems(result.items))
      .catch(setError)
      .finally(() => setSettledQuery(query));
  }, [query]);

  return (
    <>
      <h1 className="text-2xl font-bold">Quality control</h1>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      <div className="flex flex-wrap gap-2">
        {VIEWS.map((option) => (
          <button
            key={option}
            onClick={() => setView(option)}
            className={`min-h-9 rounded-full px-3 text-xs font-semibold ${
              view === option ? "bg-accent text-white" : "bg-surface-muted text-muted"
            }`}
          >
            {option}
          </button>
        ))}
      </div>

      <input
        className={inputClass}
        placeholder="Search QC number, lot, material…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />

      <Card title={loading ? "Loading…" : `${items.length} order(s)`}>
        {loading ? (
          <SkeletonRows rows={5} />
        ) : (
          <Rows>
            {items.length ? (
              items.map((item) => (
                <Row key={item.id} onClick={() => router.push(`/quality-control/${item.id}`)}>
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{item.materialName}</p>
                    <p className="font-mono text-xs text-muted">
                      {item.qcNumber} · {item.lotNumber}
                      {item.containerCode ? ` · ${item.containerCode}/Z${item.zoneNumber}` : ""}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tabular text-xs text-muted">
                      {item.onHandUnits} {item.displayUnit}
                    </span>
                    <ExpiryBadge state={item.expiryState} days={item.daysUntilExpiry} />
                    <Pill tone={statusTone(item.status)}>{item.status.replaceAll("_", " ")}</Pill>
                  </div>
                </Row>
              ))
            ) : (
              <Empty>Nothing in this view.</Empty>
            )}
          </Rows>
        )}
      </Card>
    </>
  );
}
