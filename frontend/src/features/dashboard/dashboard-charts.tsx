'use client';

import type { DashboardUnitsByProjectDto } from '@buildora/shared';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import { formatMoney, formatNumber } from '@/lib/format';

/**
 * Dashboard charts (Recharts). Colours are the validated chart tokens in globals.css
 * (light and dark steps checked with the dataviz validator): identity never relies on
 * colour alone — every chart has a legend, a hover tooltip with exact values and a
 * "Show as table" view.
 *
 * Amounts reach the chart as decimal strings; they are turned into numbers ONLY to
 * size the bars. Every number a person reads (tooltip, axis, table) is formatted from
 * the original string.
 */

const SERIES_SALES = { key: 'bookingValue', label: 'Booking value', color: 'var(--color-chart-1)' };
const SERIES_COLLECTED = {
  key: 'collected',
  label: 'Collections',
  color: 'var(--color-chart-2)',
};

export interface MonthPoint {
  month: string;
  bookings: number | null;
  bookingValue: string | null;
  collected: string | null;
}

/** "2026-07" → "Jul 2026" (calendar month, no time zone shift). */
export function monthLabel(month: string, style: 'short' | 'long' = 'short'): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Intl.DateTimeFormat('en-IN', {
    month: style,
    year: style === 'short' ? '2-digit' : 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className="size-2.5 rounded-sm"
            style={{ backgroundColor: item.color }}
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

function TooltipBox({ title, rows }: { title: string; rows: [string, string, string][] }) {
  return (
    <div className="rounded-md border bg-card px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium">{title}</p>
      {rows.map(([label, value, color]) => (
        <p key={label} className="flex items-center gap-2">
          <span aria-hidden className="size-2 rounded-sm" style={{ backgroundColor: color }} />
          <span className="text-muted-foreground">{label}</span>
          <span className="tabular ml-auto pl-3 font-medium">{value}</span>
        </p>
      ))}
    </div>
  );
}

const axisTick = { fontSize: 11, fill: 'var(--color-muted-foreground)' };

/** Monthly booking value and collections (same unit: rupees, one axis). */
export function MonthlyChart({ points }: { points: MonthPoint[] }) {
  const series = [
    ...(points.some((p) => p.bookingValue !== null) ? [SERIES_SALES] : []),
    ...(points.some((p) => p.collected !== null) ? [SERIES_COLLECTED] : []),
  ];
  const data = points.map((p) => ({
    month: p.month,
    bookingValue: Number(p.bookingValue ?? 0),
    collected: Number(p.collected ?? 0),
  }));
  const byMonth = new Map(points.map((p) => [p.month, p]));

  const tooltip = ({ active, label }: TooltipContentProps) => {
    const point = active && typeof label === 'string' ? byMonth.get(label) : undefined;
    if (!point) return null;
    return (
      <TooltipBox
        title={monthLabel(point.month, 'long')}
        rows={[
          ...(point.bookingValue !== null
            ? [
                [
                  `Booking value (${String(point.bookings ?? 0)} sold)`,
                  formatMoney(point.bookingValue),
                  SERIES_SALES.color,
                ] as [string, string, string],
              ]
            : []),
          ...(point.collected !== null
            ? [
                [SERIES_COLLECTED.label, formatMoney(point.collected), SERIES_COLLECTED.color] as [
                  string,
                  string,
                  string,
                ],
              ]
            : []),
        ]}
      />
    );
  };

  return (
    <div className="space-y-3">
      {series.length > 1 ? <Legend items={series} /> : null}
      <div className="h-64" role="img" aria-label="Monthly booking value and collections">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={2} barCategoryGap="28%" margin={{ left: 4, right: 4 }}>
            <CartesianGrid vertical={false} stroke="var(--color-border)" />
            <XAxis
              dataKey="month"
              tickFormatter={(m: string) => monthLabel(m)}
              tick={axisTick}
              tickLine={false}
              axisLine={{ stroke: 'var(--color-border)' }}
            />
            <YAxis
              width={64}
              tick={axisTick}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v: number) => formatMoney(v, 'INR', { compact: true })}
            />
            <Tooltip content={tooltip} cursor={{ fill: 'var(--color-accent)', opacity: 0.6 }} />
            {series.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                fill={s.color}
                radius={[4, 4, 0, 0]}
                maxBarSize={28}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="text-[13px]">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Show as table
        </summary>
        <table className="mt-2 w-full text-left">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Month</th>
              {series.some((s) => s.key === 'bookingValue') ? (
                <>
                  <th className="py-1 text-right font-medium">Sold</th>
                  <th className="py-1 text-right font-medium">Booking value</th>
                </>
              ) : null}
              {series.some((s) => s.key === 'collected') ? (
                <th className="py-1 text-right font-medium">Collections</th>
              ) : null}
            </tr>
          </thead>
          <tbody className="tabular">
            {points.map((p) => (
              <tr key={p.month} className="border-t">
                <td className="py-1">{monthLabel(p.month, 'long')}</td>
                {p.bookingValue !== null ? (
                  <>
                    <td className="py-1 text-right">{formatNumber(p.bookings ?? 0)}</td>
                    <td className="py-1 text-right">{formatMoney(p.bookingValue)}</td>
                  </>
                ) : null}
                {p.collected !== null ? (
                  <td className="py-1 text-right">{formatMoney(p.collected)}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

const UNIT_SERIES = [
  { key: 'available', label: 'Available', color: 'var(--color-chart-1)' },
  { key: 'onHold', label: 'On hold', color: 'var(--color-chart-3)' },
  { key: 'booked', label: 'Booked', color: 'var(--color-chart-2)' },
  { key: 'sold', label: 'Sold', color: 'var(--color-chart-6)' },
  { key: 'unavailable', label: 'Blocked / not for sale', color: 'var(--color-muted-foreground)' },
] as const;

/** Unit availability per project: one stacked bar each, counts in the tooltip and table. */
export function UnitAvailabilityChart({ projects }: { projects: DashboardUnitsByProjectDto[] }) {
  const height = Math.max(96, projects.length * 44 + 32);
  const byCode = new Map(projects.map((p) => [p.code, p]));

  const tooltip = ({ active, label }: TooltipContentProps) => {
    const p = active && typeof label === 'string' ? byCode.get(label) : undefined;
    if (!p) return null;
    return (
      <TooltipBox
        title={p.name}
        rows={UNIT_SERIES.map((s) => [s.label, formatNumber(p[s.key]), s.color])}
      />
    );
  };

  return (
    <div className="space-y-3">
      <Legend items={[...UNIT_SERIES]} />
      <div style={{ height }} role="img" aria-label="Unit availability by project">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={projects} layout="vertical" margin={{ left: 4, right: 8 }}>
            <XAxis
              type="number"
              allowDecimals={false}
              tick={axisTick}
              tickLine={false}
              axisLine={false}
            />
            <YAxis
              type="category"
              dataKey="code"
              width={56}
              tick={axisTick}
              tickLine={false}
              axisLine={false}
            />
            <Tooltip content={tooltip} cursor={{ fill: 'var(--color-accent)', opacity: 0.6 }} />
            {UNIT_SERIES.map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                stackId="units"
                fill={s.color}
                stroke="var(--color-card)"
                strokeWidth={2}
                maxBarSize={24}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="text-[13px]">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Show as table
        </summary>
        <table className="mt-2 w-full text-left">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Project</th>
              {UNIT_SERIES.map((s) => (
                <th key={s.key} className="py-1 text-right font-medium">
                  {s.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="tabular">
            {projects.map((p) => (
              <tr key={p.projectId} className="border-t">
                <td className="py-1">{p.name}</td>
                {UNIT_SERIES.map((s) => (
                  <td key={s.key} className="py-1 text-right">
                    {formatNumber(p[s.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
