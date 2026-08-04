"use client";

import type { ReactNode } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Empty } from "./ui";

/*
 * Chart layer for the dashboard.
 *
 * Colours come from the `--chart-*` tokens in globals.css, which are validated
 * per theme against the card surface. Three palettes, three jobs, never mixed:
 * status hues for stock disposition, one ordinal ramp for the expiry buckets,
 * categorical slots for the activity series.
 *
 * House rules applied throughout: solid hairline grid (never dashed), no second
 * y-axis, thin marks, a 2px surface gap between stacked fills, recessive axis
 * ink, a legend whenever more than one series is on screen, and a data table
 * under every chart so nothing is carried by colour alone.
 */

const AXIS = {
  stroke: "var(--chart-axis)",
  tick: { fill: "var(--muted)", fontSize: 11 },
} as const;

const GRID = { stroke: "var(--chart-grid)", strokeDasharray: "0" } as const;

/** Series colours are read from tokens so the theme toggle swaps them in one place. */
export const CHART_COLORS = {
  pickable: "var(--chart-status-good)",
  onHold: "var(--chart-status-warning)",
  expired: "var(--chart-status-critical)",
  horizon: ["var(--chart-horizon-1)", "var(--chart-horizon-2)", "var(--chart-horizon-3)", "var(--chart-horizon-4)"],
  received: "var(--chart-series-1)",
  issued: "var(--chart-series-2)",
  removed: "var(--chart-series-3)",
} as const;

type LegendItem = { color: string; label: string; value?: ReactNode };

/** Identity never rests on colour alone: every swatch carries its label in text ink. */
function Legend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 shrink-0 rounded-sm" style={{ background: item.color }} />
          {item.label}
          {item.value !== undefined && <span className="tabular font-semibold text-foreground">{item.value}</span>}
        </li>
      ))}
    </ul>
  );
}

function DataTable({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-xs font-semibold text-muted">Show data table</summary>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-muted">
            <tr>
              {head.map((cell) => (
                <th key={cell} className="border-b border-line py-1.5 pr-3 font-semibold">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={String(row[0])}>
                {row.map((cell, index) => (
                  <td
                    key={index}
                    className={`border-b border-line py-1.5 pr-3 ${index === 0 ? "" : "tabular"}`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

type TooltipRow = { name: string; value: number; color: string };

function TooltipCard({ title, rows, unit, total }: { title: string; rows: TooltipRow[]; unit?: string; total?: number }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg">
      <p className="font-semibold text-foreground">{title}</p>
      <ul className="mt-1 space-y-0.5">
        {rows.map((row) => (
          <li key={row.name} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-muted">
              <span aria-hidden className="size-2 rounded-sm" style={{ background: row.color }} />
              {row.name}
            </span>
            <span className="tabular font-semibold text-foreground">{row.value}</span>
          </li>
        ))}
      </ul>
      {total !== undefined && (
        <p className="mt-1.5 border-t border-line pt-1.5 text-muted">
          Total <span className="tabular font-semibold text-foreground">{total}</span> {unit}
        </p>
      )}
    </div>
  );
}

export type StockByContainer = {
  containerCode: string;
  materialName: string;
  materialSku: string;
  displayUnit: string;
  pickableUnits: number;
  onHoldUnits: number;
  expiredUnits: number;
  onHandUnits: number;
};

/**
 * Where the stock is and how much of it is usable. Horizontal so the material
 * names stay readable, stacked because the three states are one balance split
 * three ways — the bar length is the container's whole on-hand.
 */
export function StockDispositionChart({ data }: { data: StockByContainer[] }) {
  const rows = data.filter((row) => row.onHandUnits > 0);
  if (!rows.length) return <Empty>No stock on hand.</Empty>;

  const unit = rows[0].displayUnit;
  const totals = rows.reduce(
    (sum, row) => ({
      pickable: sum.pickable + row.pickableUnits,
      onHold: sum.onHold + row.onHoldUnits,
      expired: sum.expired + row.expiredUnits,
    }),
    { pickable: 0, onHold: 0, expired: 0 },
  );

  return (
    <>
      <Legend
        items={[
          { color: CHART_COLORS.pickable, label: "FEFO ready", value: totals.pickable },
          { color: CHART_COLORS.onHold, label: "On hold", value: totals.onHold },
          { color: CHART_COLORS.expired, label: "Expired", value: totals.expired },
        ]}
      />
      <ResponsiveContainer width="100%" height={Math.max(160, rows.length * 44)}>
        <BarChart data={rows} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }} barSize={14}>
          <CartesianGrid {...GRID} horizontal={false} />
          <XAxis type="number" {...AXIS} tickLine={false} allowDecimals={false} />
          <YAxis
            type="category"
            dataKey="containerCode"
            width={78}
            {...AXIS}
            tickLine={false}
            axisLine={{ stroke: "var(--chart-axis)" }}
            /* Total lives in the tick, not at the bar end: a stacked bar whose last
               segment is zero renders no mark, so a LabelList there disappears. */
            tick={(props) => {
              const row = rows[props.index];
              return (
                <g transform={`translate(${props.x},${props.y})`}>
                  <text x={-8} y={-3} textAnchor="end" fill="var(--muted)" fontSize={11}>
                    {row.containerCode}
                  </text>
                  <text x={-8} y={10} textAnchor="end" fill="var(--foreground)" fontSize={11} fontWeight={600}>
                    {row.onHandUnits}
                  </text>
                </g>
              );
            }}
          />
          <Tooltip
            cursor={{ fill: "var(--surface-muted)" }}
            content={({ active, payload }) => {
              const row = payload?.[0]?.payload as StockByContainer | undefined;
              if (!active || !row) return null;
              return (
                <TooltipCard
                  title={`${row.containerCode} · ${row.materialName}`}
                  unit={row.displayUnit}
                  total={row.onHandUnits}
                  rows={[
                    { name: "FEFO ready", value: row.pickableUnits, color: CHART_COLORS.pickable },
                    { name: "On hold", value: row.onHoldUnits, color: CHART_COLORS.onHold },
                    { name: "Expired", value: row.expiredUnits, color: CHART_COLORS.expired },
                  ]}
                />
              );
            }}
          />
          {/* stroke = surface: reads as a 2px gap between segments, not a border. */}
          <Bar dataKey="pickableUnits" stackId="stock" fill={CHART_COLORS.pickable} radius={3} stroke="var(--surface)" strokeWidth={2} />
          <Bar dataKey="onHoldUnits" stackId="stock" fill={CHART_COLORS.onHold} radius={3} stroke="var(--surface)" strokeWidth={2} />
          <Bar dataKey="expiredUnits" stackId="stock" fill={CHART_COLORS.expired} radius={3} stroke="var(--surface)" strokeWidth={2} />
        </BarChart>
      </ResponsiveContainer>
      <p className="mt-1 text-xs text-muted">Units in {unit}. The bold figure on each axis label is the container total.</p>
      <DataTable
        head={["Container", "Material", "FEFO ready", "On hold", "Expired", "On hand"]}
        rows={rows.map((row) => [
          row.containerCode,
          row.materialName,
          row.pickableUnits,
          row.onHoldUnits,
          row.expiredUnits,
          row.onHandUnits,
        ])}
      />
    </>
  );
}

export type ExpiryBucket = { key: string; label: string; lots: number; units: number };

/**
 * How close the stock is to being unusable. The buckets are an ordered scale, so
 * they take one ordinal ramp — darkest is most urgent — rather than four hues
 * that would imply four unrelated categories.
 */
export function ExpiryHorizonChart({ data }: { data: ExpiryBucket[] }) {
  if (data.every((bucket) => bucket.lots === 0)) return <Empty>No stock to age.</Empty>;

  return (
    <>
      <ResponsiveContainer width="100%" height={200}>
        <BarChart data={data} margin={{ top: 20, right: 8, bottom: 0, left: 0 }} barSize={40}>
          <CartesianGrid {...GRID} vertical={false} />
          <XAxis dataKey="label" {...AXIS} tickLine={false} axisLine={{ stroke: "var(--chart-axis)" }} />
          <YAxis {...AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
          <Tooltip
            cursor={{ fill: "var(--surface-muted)" }}
            content={({ active, payload }) => {
              const bucket = payload?.[0]?.payload as ExpiryBucket | undefined;
              if (!active || !bucket) return null;
              const index = data.findIndex((item) => item.key === bucket.key);
              return (
                <TooltipCard
                  title={bucket.label}
                  rows={[
                    { name: "Lots", value: bucket.lots, color: CHART_COLORS.horizon[index] },
                    { name: "Units", value: bucket.units, color: CHART_COLORS.horizon[index] },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="lots" radius={[4, 4, 0, 0]}>
            {data.map((bucket, index) => (
              <Cell key={bucket.key} fill={CHART_COLORS.horizon[index]} />
            ))}
            <LabelList dataKey="lots" position="top" style={{ fill: "var(--muted)", fontSize: 11 }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <p className="mt-1 text-xs text-muted">Lots by remaining shelf life. The stronger the colour, the more urgent the bucket.</p>
      <DataTable
        head={["Shelf life", "Lots", "Units"]}
        rows={data.map((bucket) => [bucket.label, bucket.lots, bucket.units])}
      />
    </>
  );
}

export type ActivityDay = { date: string; received: number; issued: number; removed: number };

/**
 * What the floor has been doing. One y-axis for all three series — they are the
 * same measure (units moved), so they belong on one scale.
 */
export function ActivityChart({ data }: { data: ActivityDay[] }) {
  if (data.every((day) => day.received + day.issued + day.removed === 0)) {
    return <Empty>No stock movements in the last 14 days.</Empty>;
  }

  // 14-day totals, not "today": on a quiet day the latest values are all zero,
  // which reads as a broken chart rather than as an idle warehouse.
  const totals = data.reduce(
    (sum, day) => ({
      received: sum.received + day.received,
      issued: sum.issued + day.issued,
      removed: sum.removed + day.removed,
    }),
    { received: 0, issued: 0, removed: 0 },
  );
  const dayLabel = (value: string) => value.slice(5).replace("-", "/");

  return (
    <>
      <Legend
        items={[
          { color: CHART_COLORS.received, label: "Received", value: totals.received },
          { color: CHART_COLORS.issued, label: "Picked", value: totals.issued },
          { color: CHART_COLORS.removed, label: "Removed", value: totals.removed },
        ]}
      />
      <ResponsiveContainer width="100%" height={220}>
        <AreaChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <defs>
            {(["received", "issued", "removed"] as const).map((key) => (
              <linearGradient key={key} id={`fill-${key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART_COLORS[key]} stopOpacity={0.18} />
                <stop offset="100%" stopColor={CHART_COLORS[key]} stopOpacity={0.02} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid {...GRID} vertical={false} />
          <XAxis dataKey="date" tickFormatter={dayLabel} {...AXIS} tickLine={false} axisLine={{ stroke: "var(--chart-axis)" }} minTickGap={16} />
          <YAxis {...AXIS} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
          <Tooltip
            cursor={{ stroke: "var(--chart-axis)", strokeWidth: 1 }}
            content={({ active, payload, label }) => {
              const day = payload?.[0]?.payload as ActivityDay | undefined;
              if (!active || !day) return null;
              return (
                <TooltipCard
                  title={String(label)}
                  rows={[
                    { name: "Received", value: day.received, color: CHART_COLORS.received },
                    { name: "Picked", value: day.issued, color: CHART_COLORS.issued },
                    { name: "Removed", value: day.removed, color: CHART_COLORS.removed },
                  ]}
                />
              );
            }}
          />
          {(
            [
              ["received", CHART_COLORS.received],
              ["issued", CHART_COLORS.issued],
              ["removed", CHART_COLORS.removed],
            ] as const
          ).map(([key, color]) => (
            <Area
              key={key}
              type="linear"
              dataKey={key}
              stroke={color}
              strokeWidth={2}
              fill={`url(#fill-${key})`}
              // 2px surface ring keeps overlapping markers readable.
              activeDot={{ r: 4, stroke: "var(--surface)", strokeWidth: 2 }}
              dot={false}
            />
          ))}
        </AreaChart>
      </ResponsiveContainer>
      <p className="mt-1 text-xs text-muted">Units moved per day, last 14 days. Legend shows the 14-day total.</p>
      <DataTable
        head={["Date", "Received", "Picked", "Removed"]}
        rows={data.map((day) => [day.date, day.received, day.issued, day.removed])}
      />
    </>
  );
}
