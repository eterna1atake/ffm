/**
 * Physical layout of the plant: one container per material, six zones (A–F) each.
 * This is seed/reference data, not business logic — the database stays the runtime
 * source of truth. Ported from rm-wms `lib/material-master.ts`.
 */
export const ZONE_LETTERS = ["A", "B", "C", "D", "E", "F"] as const;

export type ZoneLetter = (typeof ZONE_LETTERS)[number];

export type MaterialMasterItem = {
  id: string;
  sku: string;
  name: string;
  packageType: "SACK" | "CARTON";
  displayUnit: string;
  weightPerPackage: number;
  containerCode: string;
  zoneCapacityUnits: number;
};

export const MATERIAL_MASTER: MaterialMasterItem[] = [
  {
    id: "cocoa",
    sku: "COCOA-POWDER",
    name: "Cocoa Powder",
    packageType: "SACK",
    displayUnit: "Sacks",
    weightPerPackage: 25,
    containerCode: "CNT-01",
    zoneCapacityUnits: 30,
  },
  {
    id: "milk",
    sku: "WHOLE-MILK-POWDER",
    name: "Whole Milk Powder",
    packageType: "SACK",
    displayUnit: "Sacks",
    weightPerPackage: 25,
    containerCode: "CNT-02",
    zoneCapacityUnits: 30,
  },
  {
    id: "vegetable-fat",
    sku: "VEGETABLE-FAT",
    name: "Vegetable Fat",
    packageType: "CARTON",
    displayUnit: "Cartons",
    weightPerPackage: 20,
    containerCode: "CNT-03",
    zoneCapacityUnits: 40,
  },
  {
    id: "sugar",
    sku: "REFINED-SUGAR",
    name: "Refined Sugar",
    packageType: "SACK",
    displayUnit: "Sacks",
    weightPerPackage: 50,
    containerCode: "CNT-04",
    zoneCapacityUnits: 30,
  },
  {
    id: "stabilizer",
    sku: "ICE-CREAM-STABILIZER",
    name: "Ice Cream Stabilizer",
    packageType: "SACK",
    displayUnit: "Sacks",
    weightPerPackage: 25,
    containerCode: "CNT-05",
    zoneCapacityUnits: 20,
  },
];

export function locationPayload(materialSku: string, containerCode: string, zone: ZoneLetter) {
  return `WMS|V1|LOCATION|${materialSku}|${containerCode}|Z${zone}`;
}

export const SEED_USERS = [
  { username: "receiver", displayName: "Receiving Operator", role: "RECEIVER" as const },
  { username: "qc-inspector", displayName: "QC Inspector", role: "QC_INSPECTOR" as const },
  { username: "warehouse-operator", displayName: "Warehouse Operator", role: "WAREHOUSE_OPERATOR" as const },
  { username: "supervisor", displayName: "Warehouse Supervisor", role: "SUPERVISOR" as const },
  { username: "admin", displayName: "System Administrator", role: "ADMIN" as const },
];
