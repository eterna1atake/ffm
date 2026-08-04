import { DomainError } from "../errors/DomainError";

/**
 * Expiry decisions are made on *warehouse calendar days*, not on instants:
 * a lot expiring "today" is already unusable for production even at 08:00.
 * All comparisons therefore collapse timestamps into a day number in the
 * warehouse timezone. Ported from rm-wms `lib/expiry.ts`.
 */
export const DEFAULT_WAREHOUSE_TIMEZONE = "Asia/Bangkok";
export const EXPIRING_SOON_DAYS = 14;

export type ExpiryState = "EXPIRED" | "EXPIRING_TODAY" | "EXPIRING_SOON" | "NORMAL";

export class WarehouseCalendar {
  constructor(readonly timeZone: string = DEFAULT_WAREHOUSE_TIMEZONE) {}

  private parts(value: Date) {
    const formatted = new Intl.DateTimeFormat("en-CA", {
      timeZone: this.timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(value);
    const read = (type: string) => Number(formatted.find((part) => part.type === type)?.value);
    return { year: read("year"), month: read("month"), day: read("day") };
  }

  private dayNumber(value: Date) {
    const { year, month, day } = this.parts(value);
    return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
  }

  dateKey(value: Date) {
    const { year, month, day } = this.parts(value);
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  /** Calendar days from `now` until `expiry`. Negative when already expired. */
  daysUntil(expiry: Date, now: Date) {
    return this.dayNumber(expiry) - this.dayNumber(now);
  }

  /** A lot is only pickable while it has at least one full day of life left. */
  isPickable(expiry: Date | null | undefined, now: Date) {
    if (!expiry) return false;
    return this.daysUntil(expiry, now) > 0;
  }

  isExpired(expiry: Date, now: Date) {
    return this.daysUntil(expiry, now) < 0;
  }

  daysExpired(expiry: Date, now: Date) {
    return Math.max(-this.daysUntil(expiry, now), 0);
  }

  state(expiry: Date, now: Date): ExpiryState {
    const remaining = this.daysUntil(expiry, now);
    if (remaining < 0) return "EXPIRED";
    if (remaining === 0) return "EXPIRING_TODAY";
    if (remaining <= EXPIRING_SOON_DAYS) return "EXPIRING_SOON";
    return "NORMAL";
  }

  /** Parse YYYY-MM-DD (warehouse calendar date) or ISO instant from the client. */
  parseExpiryInput(value: string) {
    const trimmed = value.trim();
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dateOnly) {
      const year = Number(dateOnly[1]);
      const month = Number(dateOnly[2]);
      const day = Number(dateOnly[3]);
      const parsed = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
      if (Number.isNaN(parsed.getTime()) || this.dateKey(parsed) !== trimmed) {
        throw new DomainError("EXPIRY_INVALID", "Expiry date is not a valid date.", { value });
      }
      return parsed;
    }

    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new DomainError("EXPIRY_INVALID", "Expiry date is not a valid date.", { value });
    }
    return parsed;
  }
}
