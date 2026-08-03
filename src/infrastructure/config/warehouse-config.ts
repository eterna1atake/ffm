import type { WarehouseConfig } from "../../application/shared/UseCaseContext";
import { DEFAULT_WAREHOUSE_TIMEZONE } from "../../domain/shared/services/WarehouseCalendar";

function intFromEnv(name: string, fallback: number) {
  const raw = process.env[name];
  const parsed = raw === undefined ? Number.NaN : Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback;
}

export function loadWarehouseConfig(): WarehouseConfig {
  return {
    timeZone: process.env.WAREHOUSE_TIMEZONE?.trim() || DEFAULT_WAREHOUSE_TIMEZONE,
    receivingSessionTtlMinutes: intFromEnv("RECEIVING_SESSION_TTL_MINUTES", 15),
    pickReservationTtlMinutes: intFromEnv("PICK_RESERVATION_TTL_MINUTES", 30),
    transferReservationTtlMinutes: intFromEnv("TRANSFER_RESERVATION_TTL_MINUTES", 30),
    idempotencyTtlHours: intFromEnv("IDEMPOTENCY_TTL_HOURS", 24),
  };
}
