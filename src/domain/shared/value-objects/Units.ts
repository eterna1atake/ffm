import { DomainError } from "../errors/DomainError";

/**
 * Warehouse quantities are counted in whole packages (sacks / cartons).
 * Keeping the unit integral is what makes the arithmetic exact — there is no
 * floating point anywhere in the balance math, and MySQL stores it as INT.
 * Weight-derived values (kg) are presentation-only and computed from
 * `weightPerPackage` at the edge.
 */
export class Units {
  private constructor(readonly value: number) {}

  static readonly zero = new Units(0);

  static of(value: number | string | null | undefined, field = "quantity"): Units {
    const parsed = typeof value === "string" ? Number(value.trim()) : Number(value);
    if (!Number.isInteger(parsed) || parsed < 0) {
      throw new DomainError("QUANTITY_INVALID", `${field} must be a whole number of units.`, { field, value });
    }
    return new Units(parsed);
  }

  static positive(value: number | string | null | undefined, field = "quantity"): Units {
    const units = Units.of(value, field);
    if (units.value === 0) {
      throw new DomainError("QUANTITY_INVALID", `${field} must be greater than zero.`, { field, value });
    }
    return units;
  }

  plus(other: Units) {
    return new Units(this.value + other.value);
  }

  minus(other: Units) {
    if (other.value > this.value) {
      throw new DomainError("INSUFFICIENT_STOCK", "Quantity cannot go below zero.", {
        current: this.value,
        requested: other.value,
      });
    }
    return new Units(this.value - other.value);
  }

  /** Clamped subtraction — used for "available" style projections. */
  minusOrZero(other: Units) {
    return new Units(Math.max(this.value - other.value, 0));
  }

  min(other: Units) {
    return this.value <= other.value ? this : other;
  }

  isZero() {
    return this.value === 0;
  }

  isPositive() {
    return this.value > 0;
  }

  gt(other: Units) {
    return this.value > other.value;
  }

  gte(other: Units) {
    return this.value >= other.value;
  }

  lt(other: Units) {
    return this.value < other.value;
  }

  equals(other: Units) {
    return this.value === other.value;
  }

  toString() {
    return String(this.value);
  }
}
