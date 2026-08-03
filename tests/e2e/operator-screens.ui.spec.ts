import { expect, test } from "@playwright/test";
import { futureExpiry, passQc, receiveLot, uniqueLot } from "./helpers/warehouse";

/**
 * Screen-level smoke tests: every operator surface must render its data and its
 * primary action. The business rules are covered by the API spec; here we only
 * prove the UI is wired to them.
 */
test.describe("operator screens", () => {
  test("dashboard shows warehouse totals", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Warehouse dashboard" })).toBeVisible();
    await expect(page.getByText("FEFO ready")).toBeVisible();
    await expect(page.getByText("Containers", { exact: true })).toBeVisible();
  });

  test("receiving screen offers the scanner and lists receipts", async ({ page }) => {
    await page.goto("/receiving");
    await expect(page.getByRole("heading", { name: "Receiving" })).toBeVisible();
    await expect(page.getByPlaceholder("WMS|V1|LOCATION|SKU|CNT-01|ZA")).toBeVisible();
  });

  test("receiving a delivery through the UI reaches the review step", async ({ page }) => {
    const lot = uniqueLot("UI-COCOA");
    await page.goto("/receiving");

    await page.getByPlaceholder("WMS|V1|LOCATION|SKU|CNT-01|ZA").fill("WMS|V1|LOCATION|COCOA-POWDER|CNT-01|ZD");
    await page.getByRole("button", { name: "Submit code" }).click();

    await expect(page.getByRole("heading", { name: /Step 2/ })).toBeVisible();
    await page.getByLabel("Supplier name").fill("UI Supplier");
    await page.getByLabel("Supplier lot number").fill(lot);
    await page.getByLabel("Expiry date").fill(futureExpiry().slice(0, 10));
    await page.getByLabel(/^Quantity/).fill("4");
    await page.getByRole("button", { name: "Continue to review" }).click();

    await expect(page.getByRole("heading", { name: /Step 3/ })).toBeVisible();
    await page.getByRole("button", { name: "Confirm receipt" }).click();

    await expect(page.getByRole("heading", { name: "Receipt completed" })).toBeVisible();
    await expect(page.getByText(/A QC order was raised/)).toBeVisible();
  });

  test("QC screen filters by view and opens an order", async ({ page, request }) => {
    const received = await receiveLot(request, {
      sku: "ICE-CREAM-STABILIZER",
      container: "CNT-05",
      zone: "C",
      lotNumber: uniqueLot("UI-QC"),
      units: 3,
      expiryAt: futureExpiry(),
    });

    await page.goto("/quality-control");
    await expect(page.getByRole("heading", { name: "Quality control" })).toBeVisible();
    await page.getByRole("button", { name: "PENDING" }).click();
    await expect(page.getByText(received.qualityOrder.qcNumber)).toBeVisible();

    await page.getByText(received.qualityOrder.qcNumber).click();
    await expect(page.getByRole("button", { name: "Start inspection" })).toBeVisible();
    await expect(page.getByText("Inspection checklist")).toBeVisible();
  });

  test("picking screen creates a pick and shows the FEFO plan", async ({ page, request }) => {
    const received = await receiveLot(request, {
      sku: "VEGETABLE-FAT",
      container: "CNT-03",
      zone: "D",
      lotNumber: uniqueLot("UI-PICK"),
      units: 6,
      expiryAt: futureExpiry(),
    });
    await passQc(request, received.qualityOrder.id);

    await page.goto("/picking");
    await expect(page.getByRole("heading", { name: "FEFO picking" })).toBeVisible();
    const material = page.getByLabel("Material");
    // The option label carries the live available quantity, so match on the value.
    await material.selectOption("vegetable-fat");
    await page.getByLabel("Quantity").fill("2");
    await page.getByRole("button", { name: /Create pick and plan FEFO/ }).click();

    await expect(page.getByText("FEFO plan")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reserve stock" })).toBeVisible();
  });

  test("containers, transfers, production, cycle count and expiry pages render", async ({ page }) => {
    for (const [path, heading] of [
      ["/containers", "Containers"],
      ["/stock-transfers", "Stock transfer"],
      ["/production", "Production batches"],
      ["/cycle-count", "Cycle count"],
      ["/reports/expiry", "Expiry report"],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
    }
  });

  test("navigation reaches every module", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    for (const label of [
      "Receiving",
      "Quality Control",
      "Containers",
      "FEFO Picking",
      "Stock Transfer",
      "Production",
      "Cycle Count",
      "Expiry Report",
    ]) {
      await expect(page.getByRole("link", { name: label })).toBeVisible();
    }
  });
});
