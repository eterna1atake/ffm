#!/usr/bin/env tsx
/**
 * Generate printable QR code PNGs for every warehouse zone (5 containers × 6 zones).
 * Each PNG includes a header (material + container/zone) and the encoded payload.
 *
 * Usage:
 *   npm run qr:generate
 *   npm run qr:generate -- --out ./my-labels --size 400
 *
 * Output:
 *   output/location-qr/
 *     CNT-01/zone-a.png … zone-f.png
 *     …
 *     manifest.json
 *     print.html   ← open in browser to print all labels
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";
import sharp from "sharp";
import {
  MATERIAL_MASTER,
  ZONE_LETTERS,
  locationPayload,
  type ZoneLetter,
} from "../src/infrastructure/master-data/material-master";

type LabelEntry = {
  containerCode: string;
  materialName: string;
  materialSku: string;
  zone: ZoneLetter;
  payload: string;
  relativePath: string;
};

function parseArgs() {
  const args = process.argv.slice(2);
  let outDir = join(process.cwd(), "output", "location-qr");
  let size = 400;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--out" && args[i + 1]) {
      outDir = args[++i].startsWith("/") ? args[i] : join(process.cwd(), args[i]);
    } else if (args[i] === "--size" && args[i + 1]) {
      size = Number(args[++i]);
    }
  }

  if (!Number.isFinite(size) || size < 128) {
    throw new Error("--size must be a number >= 128");
  }

  return { outDir, size };
}

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeXml(value: string) {
  return escapeHtml(value);
}

function wrapPayload(payload: string, maxLen: number, maxLines: number) {
  if (payload.length <= maxLen) return [payload];
  const lines: string[] = [];
  for (let i = 0; i < payload.length && lines.length < maxLines; i += maxLen) {
    lines.push(payload.slice(i, i + maxLen));
  }
  return lines;
}

async function renderLabelPng(input: {
  filepath: string;
  materialName: string;
  materialSku: string;
  containerCode: string;
  zone: ZoneLetter;
  payload: string;
  qrSize: number;
}) {
  const padding = 28;
  const headerHeight = 96;
  const payloadLines = wrapPayload(input.payload, 44, 3);
  const footerHeight = 20 + payloadLines.length * 14;
  const width = input.qrSize + padding * 2;
  const height = headerHeight + input.qrSize + footerHeight + padding;

  const qrBuffer = await QRCode.toBuffer(input.payload, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: input.qrSize,
    color: { dark: "#000000", light: "#FFFFFF" },
  });

  const payloadY = headerHeight + input.qrSize + 22;
  const payloadMarkup = payloadLines
    .map((line, index) => {
      const dy = index === 0 ? 0 : 14;
      return `<tspan x="${width / 2}" dy="${dy}">${escapeXml(line)}</tspan>`;
    })
    .join("");

  const svg = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
  <rect width="100%" height="100%" fill="#ffffff"/>
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="none" stroke="#d1d5db"/>
  <text x="${width / 2}" y="32" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="21" font-weight="700" fill="#111827">${escapeXml(input.materialName)}</text>
  <text x="${width / 2}" y="58" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="15" fill="#374151">${escapeXml(input.containerCode)} · Zone ${input.zone}</text>
  <text x="${width / 2}" y="78" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="12" fill="#6b7280">${escapeXml(input.materialSku)}</text>
  <text x="${width / 2}" y="${payloadY}" text-anchor="middle" font-family="ui-monospace, Menlo, monospace" font-size="10.5" fill="#6b7280">${payloadMarkup}</text>
</svg>`);

  await sharp(svg)
    .composite([{ input: qrBuffer, top: headerHeight, left: padding }])
    .png()
    .toFile(input.filepath);
}

function writePrintSheet(outDir: string, entries: LabelEntry[]) {
  const cards = entries
    .map(
      (entry) => `
    <article class="label">
      <img src="${escapeHtml(entry.relativePath)}" alt="${escapeHtml(entry.payload)}" width="300" />
    </article>`,
    )
    .join("\n");

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Yakhmosi33 — Location QR Labels</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: system-ui, sans-serif; margin: 0; padding: 24px; background: #f4f4f5; color: #111; }
    h1 { font-size: 1.25rem; margin: 0 0 8px; }
    p.intro { margin: 0 0 24px; color: #555; font-size: 0.875rem; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 16px; }
    .label {
      background: #fff; border: 1px solid #ddd; border-radius: 12px; padding: 12px; text-align: center;
      break-inside: avoid; page-break-inside: avoid;
    }
    .label img { display: block; width: 100%; max-width: 320px; margin: 0 auto; }
    @media print {
      body { background: #fff; padding: 0; }
      .grid { gap: 8px; grid-template-columns: repeat(2, 1fr); }
      .label { border: none; border-radius: 0; padding: 0; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="no-print">
    <h1>Yakhmosi33 — Location QR Labels (${entries.length})</h1>
    <p class="intro">Each PNG already includes material, container, zone, and payload text. Print this page (Cmd/Ctrl+P) or use the PNG files directly.</p>
  </div>
  <div class="grid">${cards}
  </div>
</body>
</html>`;

  writeFileSync(join(outDir, "print.html"), html, "utf8");
}

async function main() {
  const { outDir, size } = parseArgs();
  mkdirSync(outDir, { recursive: true });

  const entries: LabelEntry[] = [];

  for (const material of MATERIAL_MASTER) {
    const containerDir = join(outDir, material.containerCode);
    mkdirSync(containerDir, { recursive: true });

    for (const zone of ZONE_LETTERS) {
      const payload = locationPayload(material.sku, material.containerCode, zone);
      const filename = `zone-${zone.toLowerCase()}.png`;
      const filepath = join(containerDir, filename);
      const relativePath = `${material.containerCode}/${filename}`;

      await renderLabelPng({
        filepath,
        materialName: material.name,
        materialSku: material.sku,
        containerCode: material.containerCode,
        zone,
        payload,
        qrSize: size,
      });

      entries.push({
        containerCode: material.containerCode,
        materialName: material.name,
        materialSku: material.sku,
        zone,
        payload,
        relativePath,
      });

      console.log(`✓ ${relativePath}`);
    }
  }

  writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(entries, null, 2)}\n`, "utf8");
  writePrintSheet(outDir, entries);

  console.log(`\nGenerated ${entries.length} labeled QR codes in ${outDir}`);
  console.log(`Open ${join(outDir, "print.html")} to print all labels.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
