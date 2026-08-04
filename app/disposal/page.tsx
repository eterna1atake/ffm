"use client";

import { useEffect, useState } from "react";
import { QrScanner } from "../_components/QrScanner";
import {
  Button,
  Card,
  Empty,
  ErrorBanner,
  ExpiryBadge,
  Field,
  Pill,
  Row,
  Rows,
  SkeletonRows,
  Stat,
  inputClass,
  statusTone,
} from "../_components/ui";
import { api, newIdempotencyKey } from "../_lib/api";

const TABS = [
  { key: "EXPIRED", label: "Expired" },
  { key: "QC_REJECTED", label: "QC rejected" },
  { key: "HISTORY", label: "History" },
] as const;

type Tab = (typeof TABS)[number]["key"];

type Candidate = {
  lotId: string;
  lotNumber: string;
  category: "EXPIRED" | "QC_REJECTED";
  materialSku: string;
  materialName: string;
  displayUnit: string;
  containerCode: string;
  onHandUnits: number;
  reservedUnits: number;
  status: string;
  qcStatus: string;
  expiryAt: string;
  effectiveExpiry: string;
  expiryState: string;
  daysUntilExpiry: number;
  locations: { zoneId: string; qrZoneCode: string; zoneNumber: number; quantityUnits: number }[];
  blockedReason: string | null;
  openReturn: { returnNumber: string; status: string } | null;
};

type HistoryEntry = {
  transactionNumber: string;
  materialName: string;
  materialSku: string;
  displayUnit: string;
  lotNumber: string;
  containerCode: string;
  qrZoneCode: string | null;
  quantityUnits: number;
  reason: string | null;
  performedBy: string;
  performedAt: string;
};

const BLOCK_LABELS: Record<string, string> = {
  STOCK_RESERVED: "Reserved — cancel the pick or transfer first",
  QC_IN_PROGRESS: "QC inspection open",
  ALREADY_LEAVING: "Already leaving via another flow",
  NO_STOCK: "No stock left",
  NOT_EXPIRED_OR_REJECTED: "Not expired or rejected",
};

export default function DisposalPage() {
  const [tab, setTab] = useState<Tab>("EXPIRED");
  const [search, setSearch] = useState("");
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [counts, setCounts] = useState({ EXPIRED: 0, QC_REJECTED: 0 });
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [reason, setReason] = useState("");
  const [scanned, setScanned] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<{ lotNumber: string; removedUnits: number; displayUnit: string } | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [settledQuery, setSettledQuery] = useState<string | null>(null);

  const params = new URLSearchParams({ tab });
  if (search.trim()) params.set("search", search.trim());
  const query = params.toString();
  const loading = settledQuery !== query;

  useEffect(() => {
    const term = search.trim() ? `&search=${encodeURIComponent(search.trim())}` : "";
    const request =
      tab === "HISTORY"
        ? api<{ items: HistoryEntry[] }>(`/api/inventory/removals?limit=100${term}`).then((result) =>
            setHistory(result.items),
          )
        : api<{ items: Candidate[]; counts: typeof counts }>(
            `/api/inventory/removals/candidates?category=${tab}${term}`,
          ).then((result) => {
            setCandidates(result.items);
            setCounts(result.counts);
          });

    request.catch(setError).finally(() => setSettledQuery(query));
  }, [query, tab, search]);

  /** Re-reads the worklist without blanking it — used after a removal. */
  function refresh() {
    return api<{ items: Candidate[]; counts: typeof counts }>(
      `/api/inventory/removals/candidates?category=${tab}`,
    ).then((result) => {
      setCandidates(result.items);
      setCounts(result.counts);
    });
  }

  function close() {
    setSelected(null);
    setReason("");
    setScanned(null);
  }

  async function confirmRemoval() {
    if (!selected) return;
    setPending("remove");
    setError(null);
    try {
      const result = await api<{ lotNumber: string; removedUnits: number }>("/api/inventory/removals", {
        method: "POST",
        body: { lotId: selected.lotId, reason, qrValue: scanned },
        idempotencyKey: newIdempotencyKey(),
      });
      setReceipt({ ...result, displayUnit: selected.displayUnit });
      close();
      await refresh();
    } catch (caught) {
      setError(caught);
      // The lot may have moved on server-side; the list must stay truthful.
      await refresh().catch(() => undefined);
    } finally {
      setPending(null);
    }
  }

  return (
    <>
      <h1 className="text-2xl font-bold">Disposal management</h1>
      <p className="text-sm text-muted">
        Expired and QC-rejected stock, taken out of inventory with a reason on the audit trail.
      </p>
      <ErrorBanner error={error} onDismiss={() => setError(null)} />

      {receipt && (
        <div className="flex items-start justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm">
          <p className="font-semibold text-emerald-700 dark:text-emerald-400">
            Removed {receipt.removedUnits} {receipt.displayUnit} — lot {receipt.lotNumber}. See History for the ledger
            entry.
          </p>
          <button onClick={() => setReceipt(null)} className="text-xs font-semibold text-muted hover:text-foreground">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <Stat label="Expired lots" value={loading ? "—" : counts.EXPIRED} tone="bad" />
        <Stat label="QC rejected lots" value={loading ? "—" : counts.QC_REJECTED} tone="bad" />
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((option) => (
          <button
            key={option.key}
            onClick={() => {
              setTab(option.key);
              close();
            }}
            className={`min-h-9 rounded-full px-3 text-xs font-semibold ${
              tab === option.key ? "bg-accent text-white" : "bg-surface-muted text-muted"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      <input
        className={inputClass}
        placeholder="Search lot, SKU, container…"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />

      {selected && (
        <Card title={`Remove lot ${selected.lotNumber}`}>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <Detail label="Material" value={`${selected.materialName} (${selected.materialSku})`} />
            <Detail label="Container" value={selected.containerCode} />
            <Detail label="On hand" value={`${selected.onHandUnits} ${selected.displayUnit}`} />
            <Detail
              label="Locations"
              value={selected.locations.map((zone) => `${zone.qrZoneCode} (${zone.quantityUnits})`).join(", ")}
            />
          </dl>

          {selected.openReturn && (
            <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
              ⚠ Return {selected.openReturn.returnNumber} is staged for this lot (
              {selected.openReturn.status.replaceAll("_", " ")}). Removing the stock here means it will not go back to
              the supplier.
            </p>
          )}

          <div className="mt-4 space-y-3">
            <Field
              label="Reason (required)"
              hint="Kept on the REMOVAL ledger row — write what an auditor would need to read."
            >
              <textarea
                className={`${inputClass} min-h-20 py-2`}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={500}
                autoFocus
                required
              />
            </Field>

            {scanned ? (
              <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
                ✓ Location scanned. It will be checked against the lot on confirm.
              </p>
            ) : (
              <details className="rounded-lg bg-surface-muted px-3 py-2">
                <summary className="cursor-pointer text-xs font-semibold text-muted">
                  Optional — scan the location to confirm you are at the right stock
                </summary>
                <div className="mt-3">
                  <QrScanner
                    label="Scan the zone QR"
                    hint={`Expected: ${selected.containerCode} · ${selected.locations
                      .map((zone) => zone.qrZoneCode)
                      .join(" / ")}`}
                    onScan={(qrValue) => setScanned(qrValue)}
                  />
                </div>
              </details>
            )}

            <Button
              variant="danger"
              full
              loading={pending === "remove"}
              disabled={reason.trim().length < 3}
              onClick={confirmRemoval}
            >
              Remove {selected.onHandUnits} {selected.displayUnit} from inventory
            </Button>
            <Button variant="secondary" full onClick={close}>
              Cancel
            </Button>
          </div>
        </Card>
      )}

      {tab === "HISTORY" ? (
        <Card title="Removal history">
          {loading ? (
            <SkeletonRows rows={5} />
          ) : (
            <Rows>
              {history.length ? (
                history.map((entry) => (
                  <Row key={entry.transactionNumber}>
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{entry.materialName}</p>
                      <p className="font-mono text-xs text-muted">
                        {entry.transactionNumber} · {entry.lotNumber} · {entry.containerCode}
                        {entry.qrZoneCode ? `/${entry.qrZoneCode}` : ""}
                      </p>
                      {entry.reason && <p className="mt-0.5 text-xs text-muted">{entry.reason}</p>}
                      <p className="mt-0.5 text-xs text-muted">
                        {entry.performedAt.slice(0, 16).replace("T", " ")} · {entry.performedBy}
                      </p>
                    </div>
                    <span className="tabular shrink-0 text-xs font-semibold text-red-600 dark:text-red-400">
                      −{entry.quantityUnits} {entry.displayUnit}
                    </span>
                  </Row>
                ))
              ) : (
                <Empty>No stock has been removed yet.</Empty>
              )}
            </Rows>
          )}
        </Card>
      ) : (
        <Card title={loading ? "Loading…" : `${candidates.length} lot(s)`}>
          {loading ? (
            <SkeletonRows rows={5} />
          ) : (
            <Rows>
              {candidates.length ? (
                candidates.map((lot) => (
                  <Row key={lot.lotId} onClick={lot.blockedReason ? undefined : () => open(lot)}>
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{lot.materialName}</p>
                      <p className="font-mono text-xs text-muted">
                        {lot.lotNumber} · {lot.containerCode}/
                        {lot.locations.map((zone) => zone.qrZoneCode).join(",") || "—"}
                      </p>
                      {lot.blockedReason && (
                        <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
                          {BLOCK_LABELS[lot.blockedReason] ?? lot.blockedReason}
                        </p>
                      )}
                      {lot.openReturn && !lot.blockedReason && (
                        <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
                          Return {lot.openReturn.returnNumber} is staged ({lot.openReturn.status.replaceAll("_", " ")})
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tabular text-xs text-muted">
                        {lot.onHandUnits} {lot.displayUnit}
                      </span>
                      <ExpiryBadge state={lot.expiryState} days={lot.daysUntilExpiry} />
                      <Pill tone={statusTone(lot.status)}>{lot.status.replaceAll("_", " ")}</Pill>
                    </div>
                  </Row>
                ))
              ) : (
                <Empty>
                  {tab === "EXPIRED" ? "No expired stock on hand." : "No QC-rejected stock waiting for removal."}
                </Empty>
              )}
            </Rows>
          )}
        </Card>
      )}
    </>
  );

  function open(lot: Candidate) {
    setReceipt(null);
    setError(null);
    setReason("");
    setScanned(null);
    setSelected(lot);
  }
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
