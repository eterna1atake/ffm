export type ScanRecord = {
  userId: string;
  context: string;
  qrValue: string;
  scanResult: "SUCCESS" | "FAILED";
  scannedLocation?: string | null;
  expectedLocation?: string | null;
  errorCode?: string | null;
};

/**
 * Scan telemetry, including *failed* scans.
 *
 * Deliberately outside the unit of work: a rejected scan rolls its transaction
 * back, and the whole point of the journal is to keep the evidence that the
 * operator scanned the wrong label. Implementations must write on their own
 * connection.
 */
export interface IScanJournal {
  record(entry: ScanRecord): Promise<void>;
}
