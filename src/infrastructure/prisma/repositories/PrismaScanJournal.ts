import type { PrismaClient } from "@prisma/client";
import type { IScanJournal, ScanRecord } from "../../../application/inventory/ports/IScanJournal";

/**
 * Uses the root client on purpose — see IScanJournal. Journal failures must never
 * fail the operation being journalled, so write errors are swallowed after being
 * logged.
 */
export class PrismaScanJournal implements IScanJournal {
  constructor(private readonly client: PrismaClient) {}

  async record(entry: ScanRecord) {
    try {
      await this.client.scanEvent.create({
        data: {
          userId: entry.userId,
          context: entry.context,
          qrValue: entry.qrValue,
          scanResult: entry.scanResult,
          scannedLocation: entry.scannedLocation ?? null,
          expectedLocation: entry.expectedLocation ?? null,
          errorCode: entry.errorCode ?? null,
        },
      });
    } catch (error) {
      console.error("[ffm] scan journal write failed", error);
    }
  }
}
