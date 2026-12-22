import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type {
  PriceTier,
  PriceUnit,
  TariffSlot,
} from '../types/tariff';
import {
  fetchTariffCompare,
  type CompareApiResponse,
} from '../services/tariffClient';
import {
  computeDailyAggregates,
  computeHourlyProfile,
  formatDayMonth,
  formatPrice,
  getPriceTier,
  tierLabel,
  tierTextColor,
  unitSuffix,
} from '../utils/tariffUtils';

interface HistoricalAnalyticsProps {
  slots: TariffSlot[];
  unit: PriceUnit;
  p25Chf: number;
  p75Chf: number;
  startDate: string;
  endDate: string;
  loading: boolean;
}

export default function HistoricalAnalytics({
  slots,
  unit,
  p25Chf,
  p75Chf,
  startDate,
  endDate,
  loading,
}: HistoricalAnalyticsProps) {
  const [tierFilter, setTierFilter] = useState<'all' | PriceTier>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(0);
  const [compareData, setCompareData] = useState<CompareApiResponse | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);

  const multiplier = unit === 'rp' ? 100 : 1;
  const pageSize = 24;

  // Fetch 3-region Primeo comparison (capped to latest 3 days of selected range for speed)
  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadCompare() {
      setCompareLoading(true);
      try {
        // Use the last 2 days of the chosen window if the range exceeds 7 days
        const startMs = Date.parse(`${startDate}T00:00:00Z`);
        const endMs = Date.parse(`${endDate}T00:00:00Z`);
        const days = Math.round((endMs - startMs) / (1000 * 60 * 60 * 24));
        let cmpStart = startDate;
        if (days > 7) {
          const d = new Date(endMs - 3 * 24 * 60 * 60 * 1000);
          cmpStart = d.toISOString().slice(0, 10);
        }

        const json = await fetchTariffCompare(cmpStart, endDate, controller.signal);
        if (active) setCompareData(json);
      } catch {
        // Ignore abort or transient comparison failure
      } finally {
        if (active) setCompareLoading(false);
      }
    }

    loadCompare();
    return () => {
      active = false;
      controller.abort();
    };
  }, [startDate, endDate]);

  const hourlyProfile = useMemo(() => {
    const raw = computeHourlyProfile(slots);
    return raw.map((h) => ({
      ...h,
      avgScaled: Number((h.avgIntegrated * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
      minScaled: Number((h.minIntegrated * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
      maxScaled: Number((h.maxIntegrated * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
      tier: getPriceTier(h.avgIntegrated, p25Chf, p75Chf),
    }));
  }, [slots, multiplier, unit, p25Chf, p75Chf]);

  const dailyAggregates = useMemo(() => {
    return computeDailyAggregates(slots).map((d) => ({
      ...d,
      minScaled: Number((d.min * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
      avgScaled: Number((d.avg * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
      maxScaled: Number((d.max * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
      spreadScaled: Number((d.spread * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
    }));
  }, [slots, multiplier, unit]);

  const compareSeries = useMemo(() => {
    if (!compareData || compareData.regions.length === 0) return [];
    const byEpoch = new Map<
      number,
      {
        label: string;
        epoch: number;
        avag?: number;
        primeo?: number;
        elag?: number;
      }
    >();

    for (const reg of compareData.regions) {
      // Sample hourly (00 minutes) for clean 3-line comparison
      for (const s of reg.slots) {
        if (!s.zurichTime.endsWith(':00')) continue;
        let row = byEpoch.get(s.startEpochMs);
        if (!row) {
          row = {
            epoch: s.startEpochMs,
            label: `${s.zurichDate.slice(5)} ${s.zurichTime}`,
          };
          byEpoch.set(s.startEpochMs, row);
        }
        const scaled = Number((s.integrated * multiplier).toFixed(unit === 'rp' ? 2 : 4));
        if (reg.region === 'NetzDynamischAVAG') row.avag = scaled;
        if (reg.region === 'NetzDynamisch') row.primeo = scaled;
        if (reg.region === 'NetzDynamischELAG') row.elag = scaled;
      }
    }

    return Array.from(byEpoch.values()).sort((a, b) => a.epoch - b.epoch);
  }, [compareData, multiplier, unit]);

  const filteredSlots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return slots.filter((s) => {
      if (tierFilter !== 'all') {
        const tier = getPriceTier(s.integrated, p25Chf, p75Chf);
        if (tier !== tierFilter) return false;
      }
      if (q) {
        const matchDate = s.zurichDate.includes(q);
        const matchTime = s.zurichTime.includes(q);
        const matchPrice = (s.integrated * 100).toFixed(2).includes(q);
        if (!matchDate && !matchTime && !matchPrice) return false;
      }
      return true;
    });
  }, [slots, tierFilter, searchQuery, p25Chf, p75Chf]);

  const totalPages = Math.max(1, Math.ceil(filteredSlots.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const visibleSlots = filteredSlots.slice(
    safePage * pageSize,
    safePage * pageSize + pageSize
  );

  useEffect(() => {
    setPage(0);
  }, [tierFilter, searchQuery, startDate, endDate]);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-[340px] bg-white border border-slate-200 rounded-lg animate-pulse" />
          <div className="h-[340px] bg-white border border-slate-200 rounded-lg animate-pulse" />
        </div>
        <div className="h-[320px] bg-white border border-slate-200 rounded-lg animate-pulse" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Row 1: 24-Hour Intraday Profile + Daily Min/Avg/Max Volatility */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6">
          <div className="pb-4 border-b border-slate-100 mb-4">
            <h2 className="text-base font-semibold text-slate-900">
              Average Price by Hour of Day (CET/CEST)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Identifies recurring low-tariff valleys and grid congestion peaks across the selected period.
            </p>
          </div>
          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hourlyProfile} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={{ stroke: '#E2E8F0' }}
                  interval={2}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={false}
                  width={44}
                />
                <Tooltip
                  cursor={{ fill: '#F1F5F9' }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const item = payload[0].payload as (typeof hourlyProfile)[number];
                    return (
                      <div className="bg-white border border-slate-200 rounded-lg shadow-md p-3 text-xs font-mono tabular-nums">
                        <p className="font-sans font-semibold text-slate-900 mb-1.5">
                          Hour {item.label} – {String((item.hour + 1) % 24).padStart(2, '0')}:00 CET
                        </p>
                        <p className="text-slate-700">
                          Avg: <strong className="text-slate-900">{formatPrice(item.avgIntegrated, unit)}/kWh</strong>
                        </p>
                        <p className="text-emerald-700">
                          Min: {formatPrice(item.minIntegrated, unit)}/kWh
                        </p>
                        <p className="text-red-700">
                          Max: {formatPrice(item.maxIntegrated, unit)}/kWh
                        </p>
                        <p className="text-slate-400 font-sans mt-1">
                          {item.samples} intervals sampled
                        </p>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="avgScaled" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                  {hourlyProfile.map((entry) => (
                    <Cell
                      key={`hour-${entry.hour}`}
                      fill={
                        entry.tier === 'low'
                          ? '#0F766E'
                          : entry.tier === 'peak'
                          ? '#DC2626'
                          : '#64748B'
                      }
                      fillOpacity={0.85}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="flex items-center gap-5 text-xs text-slate-500 pt-3 border-t border-slate-100 mt-2">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-teal-700 inline-block" />
              Low quartile
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-slate-500 inline-block" />
              Standard
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
              Peak quartile
            </span>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6">
          <div className="pb-4 border-b border-slate-100 mb-4">
            <h2 className="text-base font-semibold text-slate-900">
              Daily Price Range (Min · Average · Max)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Day-by-day spread in {unitSuffix(unit)} showing arbitrage potential for load shifting.
            </p>
          </div>
          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={dailyAggregates} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="date"
                  tickFormatter={(d: string) => d.slice(5)}
                  tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={{ stroke: '#E2E8F0' }}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={false}
                  width={44}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const item = payload[0].payload as (typeof dailyAggregates)[number];
                    return (
                      <div className="bg-white border border-slate-200 rounded-lg shadow-md p-3 text-xs font-mono tabular-nums">
                        <p className="font-sans font-semibold text-slate-900 mb-1.5">
                          {item.label}
                        </p>
                        <p className="text-red-700">Max: {formatPrice(item.max, unit)}/kWh</p>
                        <p className="text-slate-900 font-semibold">
                          Avg: {formatPrice(item.avg, unit)}/kWh
                        </p>
                        <p className="text-emerald-700">Min: {formatPrice(item.min, unit)}/kWh</p>
                        <p className="text-slate-500 mt-1 pt-1 border-t border-slate-100">
                          Daily spread: {formatPrice(item.spread, unit)}/kWh
                        </p>
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="maxScaled"
                  name="Daily Peak"
                  stroke="#DC2626"
                  strokeWidth={1.5}
                  dot={dailyAggregates.length <= 14}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="avgScaled"
                  name="Daily Average"
                  stroke="#0F172A"
                  strokeWidth={2}
                  dot={dailyAggregates.length <= 14}
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="minScaled"
                  name="Daily Low"
                  stroke="#0F766E"
                  strokeWidth={1.5}
                  dot={dailyAggregates.length <= 14}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <div className="flex items-center gap-5 text-xs text-slate-500 pt-3 border-t border-slate-100 mt-2">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-red-600 inline-block" />
              Daily Peak
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-slate-900 inline-block" />
              Daily Average
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-teal-700 inline-block" />
              Daily Low
            </span>
          </div>
        </section>
      </div>

      {/* Row 2: Regional Grid Benchmark (Wangen bei Olten AVAG vs Primeo Netz vs ELAG) */}
      <section className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-100 mb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Primeo Regional Grid Comparison
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Live comparison of Wangen bei Olten (AVAG) against Primeo Netz Core and neighboring ELAG Gretzenbach.
            </p>
          </div>
          {compareData && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono tabular-nums text-slate-600">
              {compareData.regions.map((r) => (
                <span key={r.region}>
                  <span className="font-sans text-slate-500">
                    {r.region === 'NetzDynamischAVAG'
                      ? 'AVAG'
                      : r.region === 'NetzDynamisch'
                      ? 'Primeo Core'
                      : 'ELAG'}
                    :{' '}
                  </span>
                  <strong className="text-slate-900">
                    {formatPrice(r.summary.avg, unit)}
                  </strong>{' '}
                  avg
                </span>
              ))}
            </div>
          )}
        </div>

        {compareLoading ? (
          <div className="h-[240px] bg-slate-50 rounded animate-pulse" />
        ) : compareSeries.length > 0 ? (
          <div className="h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={compareSeries} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={{ stroke: '#E2E8F0' }}
                  minTickGap={36}
                />
                <YAxis
                  tick={{ fill: '#64748B', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  tickLine={false}
                  axisLine={false}
                  width={48}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#E2E8F0',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontFamily: 'JetBrains Mono',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Line
                  type="stepAfter"
                  dataKey="avag"
                  name="AVAG (Wangen b. Olten)"
                  stroke="#0F766E"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="stepAfter"
                  dataKey="primeo"
                  name="Primeo Netz Core"
                  stroke="#0F172A"
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  type="stepAfter"
                  dataKey="elag"
                  name="ELAG Gretzenbach"
                  stroke="#B45309"
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  dot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="text-sm text-slate-500 py-8 text-center">
            Comparison data unavailable for the selected range.
          </p>
        )}
      </section>

      {/* Row 3: High-Density 15-Minute Tariff Ledger Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              15-Minute Tariff Ledger
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              Showing {filteredSlots.length.toLocaleString()} of {slots.length.toLocaleString()} intervals
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter date, time, price..."
                aria-label="Filter tariff rows"
                className="pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-700 w-48"
              />
            </div>

            <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md">
              {(['all', 'low', 'standard', 'peak'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => setTierFilter(tier)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                    tierFilter === tier
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tier}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                <th className="py-2.5 px-5">Date (Zurich)</th>
                <th className="py-2.5 px-4">Interval</th>
                <th className="py-2.5 px-4">Tier</th>
                <th className="py-2.5 px-4 text-right">Dynamic Grid</th>
                <th className="py-2.5 px-4 text-right">Fixed Levies</th>
                <th className="py-2.5 px-4 text-right">Energy</th>
                <th className="py-2.5 px-5 text-right">Total Integrated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {visibleSlots.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No 15-minute slots match your active filter.
                  </td>
                </tr>
              ) : (
                visibleSlots.map((slot) => {
                  const tier = getPriceTier(slot.integrated, p25Chf, p75Chf);
                  return (
                    <tr
                      key={slot.startTimestamp}
                      className="hover:bg-slate-50/80 transition-colors"
                    >
                      <td className="py-2.5 px-5 text-slate-700 whitespace-nowrap">
                        {formatDayMonth(slot.zurichDate)}
                      </td>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {slot.zurichTime}
                      </td>
                      <td className={`py-2.5 px-4 font-medium whitespace-nowrap ${tierTextColor(tier)}`}>
                        {tierLabel(tier)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-teal-800">
                        {formatPrice(slot.gridUsage, unit)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                        {formatPrice(slot.levies, unit)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-600">
                        {formatPrice(slot.electricity, unit)}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {formatPrice(slot.integrated, unit)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="px-5 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span className="tabular-nums">
            Page {safePage + 1} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
