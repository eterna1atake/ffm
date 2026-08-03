import { DomainError } from "../../shared/errors/DomainError";

export type BomInputLine = {
  materialId: string;
  /** Raw-material units consumed per one produced unit of finished goods. */
  unitsPerProducedUnit: number;
};

export type ExplodedBomLine = {
  materialId: string;
  unitsPerBatch: number;
  requiredUnits: number;
};

/**
 * Turns a recipe into a whole-unit pick requirement for one batch.
 *
 * Rounds **up**: you cannot issue 3.2 sacks, and running the line short is worse
 * than carrying a little back to the warehouse. The unrounded figure is kept so
 * the theoretical consumption stays auditable against the issued quantity.
 */
export class BomExplosion {
  static explode(input: { plannedUnits: number; lines: readonly BomInputLine[] }): ExplodedBomLine[] {
    if (!Number.isInteger(input.plannedUnits) || input.plannedUnits <= 0) {
      throw new DomainError("QUANTITY_INVALID", "Planned units must be a whole number greater than zero.", {
        plannedUnits: input.plannedUnits,
      });
    }
    if (!input.lines.length) {
      throw new DomainError("VALIDATION_FAILED", "A production batch needs at least one BOM line.");
    }

    const seen = new Set<string>();
    return input.lines.map((line) => {
      if (seen.has(line.materialId)) {
        throw new DomainError("VALIDATION_FAILED", "The same material appears twice in the BOM.", {
          materialId: line.materialId,
        });
      }
      seen.add(line.materialId);

      if (!Number.isFinite(line.unitsPerProducedUnit) || line.unitsPerProducedUnit <= 0) {
        throw new DomainError("VALIDATION_FAILED", "Each BOM line needs a positive quantity per produced unit.", {
          materialId: line.materialId,
          unitsPerProducedUnit: line.unitsPerProducedUnit,
        });
      }

      const unitsPerBatch = line.unitsPerProducedUnit * input.plannedUnits;
      return {
        materialId: line.materialId,
        unitsPerBatch,
        requiredUnits: Math.ceil(unitsPerBatch),
      };
    });
  }
}
