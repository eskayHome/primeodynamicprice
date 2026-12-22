import { useMemo, useState } from 'react';
import {
  Area,
  Brush,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { PriceUnit, TariffSlot } from '../types/tariff';
import {
  formatDayMonth,
  formatPrice,
  getPriceTier,
  tierLabel,
  tierTextColor,
  unitSuffix,
} from '../utils/tariffUtils';

interface PriceTimelineChartProps {
  slots: TariffSlot[];
  unit: PriceUnit;
  averageChf: number;
  p25Chf: number;
  p75Chf: number;
  nowMs: number;
  highlightedWindow?: {
    startEpochMs: number;
    endEpochMs: number;
    label: string;
  } | null;
  loading?: boolean;
}

type ChartMode = 'total' | 'stacked';
type ResolutionMode = '15m' | '1h';

interface ChartDatum {
  key: string;
  axisLabel: string;
  fullDateLabel: string;
  timeRangeLabel: string;
  startEpochMs: number;
  endEpochMs: number;
  integrated: number;
  electricity: number;
  gridUsage: number;
  levies: number;
  rawIntegratedChf: number;
  rawElectricityChf: number;
  rawGridUsageChf: number;
  rawLeviesChf: number;
  isCurrent: boolean;
}

export default function PriceTimelineChart({
  slots,
  unit,
  averageChf,
  p25Chf,
  p75Chf,
  nowMs,
  highlightedWindow,
  loading = false,
}: PriceTimelineChartProps) {
  const [chartMode, setChartMode] = useState<ChartMode>('total');
  const [resolution, setResolution] = useState<ResolutionMode>('15m');

  const isMultiDay = useMemo(() => {
    if (slots.length === 0) return false;
    return slots[0].zurichDate !== slots[slots.length - 1].zurichDate;
  }, [slots]);

  const effectiveResolution: ResolutionMode =
    slots.length > 672 && resolution === '15m' ? '15m' : resolution;

  const multiplier = unit === 'rp' ? 100 : 1;

  const chartData = useMemo<ChartDatum[]>(() => {
    if (slots.length === 0) return [];

    if (effectiveResolution === '1h') {
      const hourGroups = new Map<string, TariffSlot[]>();
      for (const s of slots) {
        const hourKey = `${s.zurichDate} ${String(s.zurichHour).padStart(2, '0')}`;
        const list = hourGroups.get(hourKey);
        if (list) list.push(s);
        else hourGroups.set(hourKey, [s]);
      }

      return Array.from(hourGroups.entries()).map(([key, group]) => {
        const n = group.length;
        const avgInt = group.reduce((acc, s) => acc + s.integrated, 0) / n;
        const avgElec = group.reduce((acc, s) => acc + s.electricity, 0) / n;
        const avgGridU = group.reduce((acc, s) => acc + s.gridUsage, 0) / n;
        const avgLev = group.reduce((acc, s) => acc + s.levies, 0) / n;
        const first = group[0];
        const last = group[group.length - 1];
        const endHourStr = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Europe/Zurich',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(new Date(last.endEpochMs));

        const shortDay = first.zurichDate.slice(5); // MM-DD
        return {
          key,
          axisLabel: isMultiDay
            ? `${shortDay} ${String(first.zurichHour).padStart(2, '0')}:00`
            : `${String(first.zurichHour).padStart(2, '0')}:00`,
          fullDateLabel: formatDayMonth(first.zurichDate),
          timeRangeLabel: `${String(first.zurichHour).padStart(2, '0')}:00 – ${endHourStr} CET`,
          startEpochMs: first.startEpochMs,
          endEpochMs: last.endEpochMs,
          integrated: Number((avgInt * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
          electricity: Number((avgElec * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
          gridUsage: Number((avgGridU * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
          levies: Number((avgLev * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
          rawIntegratedChf: avgInt,
          rawElectricityChf: avgElec,
          rawGridUsageChf: avgGridU,
          rawLeviesChf: avgLev,
          isCurrent: nowMs >= first.startEpochMs && nowMs < last.endEpochMs,
        };
      });
    }

    return slots.map((s) => {
      const endTimeStr = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Zurich',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(s.endEpochMs));
      const shortDay = s.zurichDate.slice(5);
      return {
        key: `${s.zurichDate} ${s.zurichTime}`,
        axisLabel: isMultiDay ? `${shortDay} ${s.zurichTime}` : s.zurichTime,
        fullDateLabel: formatDayMonth(s.zurichDate),
        timeRangeLabel: `${s.zurichTime} – ${endTimeStr} CET`,
        startEpochMs: s.startEpochMs,
        endEpochMs: s.endEpochMs,
        integrated: Number((s.integrated * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
        electricity: Number((s.electricity * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
        gridUsage: Number((s.gridUsage * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
        levies: Number((s.levies * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
        rawIntegratedChf: s.integrated,
        rawElectricityChf: s.electricity,
        rawGridUsageChf: s.gridUsage,
        rawLeviesChf: s.levies,
        isCurrent: nowMs >= s.startEpochMs && nowMs < s.endEpochMs,
      };
    });
  }, [slots, effectiveResolution, multiplier, unit, isMultiDay, nowMs]);

  const currentAxisKey = useMemo(() => {
    const found = chartData.find((d) => d.isCurrent);
    return found?.axisLabel ?? null;
  }, [chartData]);

  const highlightBounds = useMemo(() => {
    if (!highlightedWindow || chartData.length === 0) return null;
    const startItem = chartData.find(
      (d) =>
        d.startEpochMs >= highlightedWindow.startEpochMs ||
        (highlightedWindow.startEpochMs >= d.startEpochMs &&
          highlightedWindow.startEpochMs < d.endEpochMs)
    );
    const matching = chartData.filter(
      (d) =>
        d.startEpochMs >= highlightedWindow.startEpochMs &&
        d.endEpochMs <= highlightedWindow.endEpochMs
    );
    const endItem = matching[matching.length - 1] ?? startItem;
    if (!startItem || !endItem) return null;
    return {
      x1: startItem.axisLabel,
      x2: endItem.axisLabel,
      label: highlightedWindow.label,
    };
  }, [highlightedWindow, chartData]);

  const avgScaled = Number((averageChf * multiplier).toFixed(unit === 'rp' ? 2 : 4));

  const yDomain = useMemo<[number, number]>(() => {
    if (chartData.length === 0) return [0, unit === 'rp' ? 45 : 0.45];
    const maxVal = Math.max(...chartData.map((d) => d.integrated));
    const padded = Math.ceil((maxVal * 1.12) / (unit === 'rp' ? 5 : 0.05)) * (unit === 'rp' ? 5 : 0.05);
    return [0, padded];
  }, [chartData, unit]);

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="flex items-center justify-between mb-6">
          <div className="h-5 w-52 bg-slate-100 rounded animate-pulse" />
          <div className="h-8 w-64 bg-slate-100 rounded animate-pulse" />
        </div>
        <div className="h-[380px] w-full bg-slate-50 border border-slate-100 rounded animate-pulse" />
      </div>
    );
  }

  if (chartData.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-12 text-center">
        <p className="text-base font-medium text-slate-800">
          No tariff intervals available for this date range
        </p>
        <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
          Primeo Energie publishes next-day dynamic tariffs daily by 18:00 CET. Try selecting today or an earlier date in 2026.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-100">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Dynamic Tariff Price Curve
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {chartData.length.toLocaleString()} intervals · Europe/Zurich time · Avg {formatPrice(averageChf, unit)}/{unit === 'rp' ? 'kWh' : 'kWh'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Chart display mode"
            className="inline-flex items-center p-0.5 bg-slate-100 rounded-md"
          >
            <button
              type="button"
              onClick={() => setChartMode('total')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                chartMode === 'total'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Total Price
            </button>
            <button
              type="button"
              onClick={() => setChartMode('stacked')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                chartMode === 'stacked'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cost Breakdown
            </button>
          </div>

          <div
            role="group"
            aria-label="Time resolution"
            className="inline-flex items-center p-0.5 bg-slate-100 rounded-md"
          >
            <button
              type="button"
              onClick={() => setResolution('15m')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                resolution === '15m'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              15-min
            </button>
            <button
              type="button"
              onClick={() => setResolution('1h')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                resolution === '1h'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Hourly
            </button>
          </div>
        </div>
      </div>

      {/* Inline Legend Strip (clean unboxed metadata) */}
      <div className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs text-slate-600">
        {chartMode === 'total' ? (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-0.5 bg-teal-700 inline-block" />
              Total Integrated Tariff ({unitSuffix(unit)})
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-3 h-0 border-t border-dashed border-slate-400 inline-block" />
              Period Average ({formatPrice(averageChf, unit)})
            </span>
            {currentAxisKey && (
              <span className="inline-flex items-center gap-2">
                <span className="w-0.5 h-3 bg-slate-900 inline-block" />
                Current Slot (Now)
              </span>
            )}
            {highlightBounds && (
              <span className="inline-flex items-center gap-2">
                <span className="w-3 h-3 bg-emerald-100 border border-emerald-400 inline-block rounded-xs" />
                {highlightBounds.label}
              </span>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-teal-600 inline-block rounded-xs" />
              Dynamic Grid Usage (variable)
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-slate-400 inline-block rounded-xs" />
              Fixed Grid & Federal Levies (SDL / KEV)
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="w-2.5 h-2.5 bg-slate-800 inline-block rounded-xs" />
              Energy Component (fixed in 2026)
            </span>
          </div>
        )}
        <span className="text-slate-400">
          {chartData.length > 120 ? 'Drag slider below chart to zoom' : 'Hover any interval for breakdown'}
        </span>
      </div>

      <div className="h-[390px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={chartData}
            margin={{ top: 12, right: 16, left: 4, bottom: chartData.length > 120 ? 12 : 4 }}
          >
            <defs>
              <linearGradient id="primeoTotalFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#0F766E" stopOpacity={0.18} />
                <stop offset="95%" stopColor="#0F766E" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
            <XAxis
              dataKey="axisLabel"
              tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
              tickLine={false}
              axisLine={{ stroke: '#E2E8F0' }}
              minTickGap={34}
            />
            <YAxis
              domain={yDomain}
              tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
              tickLine={false}
              axisLine={false}
              width={52}
              tickFormatter={(v: number) =>
                unit === 'rp' ? `${v.toFixed(0)}` : `${v.toFixed(2)}`
              }
            />
            <Tooltip
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const d = payload[0].payload as ChartDatum;
                const tier = getPriceTier(d.rawIntegratedChf, p25Chf, p75Chf);
                const diffPct =
                  averageChf > 0
                    ? ((d.rawIntegratedChf - averageChf) / averageChf) * 100
                    : 0;

                return (
                  <div className="bg-white border border-slate-200 rounded-lg shadow-lg p-3.5 min-w-[235px] text-xs">
                    <div className="flex items-center justify-between gap-4 pb-2 mb-2 border-b border-slate-100">
                      <div>
                        <p className="font-semibold text-slate-900">{d.fullDateLabel}</p>
                        <p className="font-mono text-slate-500 tabular-nums">{d.timeRangeLabel}</p>
                      </div>
                      <span className={`font-semibold ${tierTextColor(tier)}`}>
                        {tierLabel(tier)}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between mb-2.5">
                      <span className="text-slate-600 font-medium">Total Integrated</span>
                      <div className="text-right">
                        <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                          {formatPrice(d.rawIntegratedChf, unit)}/kWh
                        </span>
                        <span className="block font-mono text-[11px] text-slate-500 tabular-nums">
                          {diffPct >= 0 ? '+' : ''}
                          {diffPct.toFixed(1)}% vs period avg
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1 pt-2 border-t border-slate-100 font-mono tabular-nums">
                      <div className="flex justify-between text-slate-600">
                        <span className="font-sans">Dynamic Grid Usage</span>
                        <span className="text-teal-700 font-medium">
                          {formatPrice(d.rawGridUsageChf, unit)}
                        </span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span className="font-sans">Fixed Grid & Levies</span>
                        <span>{formatPrice(d.rawLeviesChf, unit)}</span>
                      </div>
                      <div className="flex justify-between text-slate-600">
                        <span className="font-sans">Energy Component</span>
                        <span>{formatPrice(d.rawElectricityChf, unit)}</span>
                      </div>
                    </div>
                  </div>
                );
              }}
            />

            {highlightBounds && (
              <ReferenceArea
                x1={highlightBounds.x1}
                x2={highlightBounds.x2}
                fill="#10B981"
                fillOpacity={0.14}
                stroke="#059669"
                strokeOpacity={0.35}
              />
            )}

            {chartMode === 'total' ? (
              <>
                <Area
                  type="stepAfter"
                  dataKey="integrated"
                  stroke="#0F766E"
                  strokeWidth={2}
                  fill="url(#primeoTotalFill)"
                  isAnimationActive={false}
                />
                <ReferenceLine
                  y={avgScaled}
                  stroke="#94A3B8"
                  strokeDasharray="4 4"
                  strokeWidth={1.25}
                />
              </>
            ) : (
              <>
                <Area
                  type="stepAfter"
                  dataKey="electricity"
                  stackId="tariff"
                  stroke="#1E293B"
                  strokeWidth={1}
                  fill="#1E293B"
                  fillOpacity={0.82}
                  isAnimationActive={false}
                />
                <Area
                  type="stepAfter"
                  dataKey="levies"
                  stackId="tariff"
                  stroke="#64748B"
                  strokeWidth={1}
                  fill="#94A3B8"
                  fillOpacity={0.75}
                  isAnimationActive={false}
                />
                <Area
                  type="stepAfter"
                  dataKey="gridUsage"
                  stackId="tariff"
                  stroke="#0F766E"
                  strokeWidth={1.5}
                  fill="#0D9488"
                  fillOpacity={0.78}
                  isAnimationActive={false}
                />
                <Line
                  type="stepAfter"
                  dataKey="integrated"
                  stroke="#0F172A"
                  strokeWidth={1.5}
                  dot={false}
                  isAnimationActive={false}
                />
              </>
            )}

            {currentAxisKey && (
              <ReferenceLine
                x={currentAxisKey}
                stroke="#0F172A"
                strokeWidth={1.75}
                label={{
                  value: 'Now',
                  position: 'insideTopRight',
                  fill: '#0F172A',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              />
            )}

            {chartData.length > 120 && (
              <Brush
                dataKey="axisLabel"
                height={26}
                stroke="#0F766E"
                fill="#F8FAFC"
                travellerWidth={8}
              />
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
