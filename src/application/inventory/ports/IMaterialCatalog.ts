export type MaterialSummary = {
  id: string;
  sku: string;
  name: string;
  packageType: "SACK" | "CARTON";
  displayUnit: string;
  weightPerPackage: number;
  containerId: string | null;
  containerCode: string | null;
};

/** Read-only master data lookup. */
export interface IMaterialCatalog {
  listActive(): Promise<MaterialSummary[]>;

  findById(materialId: string): Promise<MaterialSummary | null>;
}
