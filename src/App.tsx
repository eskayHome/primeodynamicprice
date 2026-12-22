import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Download,
  RefreshCw,
} from 'lucide-react';
import PriceTimelineChart from './components/PriceTimelineChart';
import HistoricalAnalytics from './components/HistoricalAnalytics';
import LoadPlanner from './components/LoadPlanner';
import ApiAndHostingGuide from './components/ApiAndHostingGuide';
import { fetchTariffRange } from './services/tariffClient';
import {
  REGIONS,
  type PriceUnit,
  type TariffApiResponse,
  type TariffRegionId,
} from './types/tariff';
import {
  buildCsvExport,
  findCurrentSlot,
  findOptimalContiguousWindow,
  formatDayMonth,
  formatPrice,
  formatPriceNumber,
  formatShortDate,
  getPriceTier,
  getZurichClockString,
  getZurichTodayString,
  shiftCalendarDate,
  tierLabel,
  tierTextColor,
  unitSuffix,
} from './utils/tariffUtils';

type NavTab = 'live' | 'history' | 'planner' | 'guide';
type RangePreset = 'today' | '48h' | '7d' | '30d' | 'custom';

const STORAGE_KEY_REGION = 'primeo_pulse_region';
const STORAGE_KEY_UNIT = 'primeo_pulse_unit';

function loadStoredRegion(): TariffRegionId {
  try {
    const val = localStorage.getItem(STORAGE_KEY_REGION);
    if (
      val === 'NetzDynamischAVAG' ||
      val === 'NetzDynamisch' ||
      val === 'NetzDynamischELAG'
    ) {
      return val;
    }
  } catch {
    // ignore
  }
  return 'NetzDynamischAVAG';
}

function loadStoredUnit(): PriceUnit {
  try {
    const val = localStorage.getItem(STORAGE_KEY_UNIT);
    if (val === 'rp' || val === 'chf') return val;
  } catch {
    // ignore
  }
  return 'rp';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('live');
  const [region, setRegion] = useState<TariffRegionId>(loadStoredRegion);
  const [unit, setUnit] = useState<PriceUnit>(loadStoredUnit);
  const [preset, setPreset] = useState<RangePreset>('48h');

  const todayDate = useMemo(() => getZurichTodayString(), []);
  const tomorrowDate = useMemo(() => shiftCalendarDate(todayDate, 1), [todayDate]);
  const dayAfterTomorrow = useMemo(() => shiftCalendarDate(todayDate, 2), [todayDate]);

  const [customStart, setCustomStart] = useState<string>(() =>
    shiftCalendarDate(getZurichTodayString(), -14)
  );
  const [customEnd, setCustomEnd] = useState<string>(() => getZurichTodayString());

  // Always maintain live Today+Tomorrow slots for Current Slot KPI & countdown
  const [liveData, setLiveData] = useState<TariffApiResponse | null>(null);
  const [rangeData, setRangeData] = useState<TariffApiResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [zurichClock, setZurichClock] = useState<string>(() => getZurichClockString());

  // Live clock tick every 15 seconds (and 1s clock update)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      setZurichClock(getZurichClockString());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Persist user region and unit preferences
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_REGION, region);
      localStorage.setItem(STORAGE_KEY_UNIT, unit);
    } catch {
      // ignore
    }
  }, [region, unit]);

  // Compute active API date range
  const { startDate, endDate } = useMemo(() => {
    switch (preset) {
      case 'today':
        return { startDate: todayDate, endDate: tomorrowDate };
      case '48h':
        return { startDate: todayDate, endDate: dayAfterTomorrow };
      case '7d':
        return {
          startDate: shiftCalendarDate(todayDate, -6),
          endDate: tomorrowDate,
        };
      case '30d':
        return {
          startDate: shiftCalendarDate(todayDate, -29),
          endDate: tomorrowDate,
        };
      case 'custom': {
        const safeStart = customStart <= customEnd ? customStart : customEnd;
        const inclusiveEnd = shiftCalendarDate(
          customEnd >= customStart ? customEnd : customStart,
          1
        );
        return { startDate: safeStart, endDate: inclusiveEnd };
      }
    }
  }, [preset, todayDate, tomorrowDate, dayAfterTomorrow, customStart, customEnd]);

  // Fetch live 48h feed for real-time current price KPI
  const fetchLiveFeed = useCallback(async () => {
    try {
      const json = await fetchTariffRange(todayDate, dayAfterTomorrow, region);
      setLiveData(json);
    } catch {
      // Handled by main fetch error banner if primary fails
    }
  }, [todayDate, dayAfterTomorrow, region]);

  // Fetch active chart range
  const fetchRangeFeed = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const json = await fetchTariffRange(startDate, endDate, region);
      setRangeData(json);
      if (preset === '48h') {
        setLiveData(json);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not reach Primeo Energie tariff feed.'
      );
    } finally {
      setLoading(false);
    }
  }, [startDate, endDate, region, preset]);

  useEffect(() => {
    fetchRangeFeed();
  }, [fetchRangeFeed]);

  useEffect(() => {
    if (preset !== '48h') {
      fetchLiveFeed();
    }
  }, [preset, fetchLiveFeed]);

  const currentRegionInfo = useMemo(
    () => REGIONS.find((r) => r.id === region) ?? REGIONS[0],
    [region]
  );

  const currentSlot = useMemo(() => {
    const source = liveData?.slots ?? rangeData?.slots ?? [];
    return findCurrentSlot(source, nowMs);
  }, [liveData, rangeData, nowMs]);

  const nextSlot = useMemo(() => {
    const source = liveData?.slots ?? rangeData?.slots ?? [];
    if (!currentSlot) return null;
    return source.find((s) => s.startEpochMs === currentSlot.endEpochMs) ?? null;
  }, [liveData, rangeData, currentSlot]);

  const todayOnlySlots = useMemo(() => {
    const source = liveData?.slots ?? [];
    return source.filter((s) => s.zurichDate === todayDate);
  }, [liveData, todayDate]);

  const tomorrowOnlySlots = useMemo(() => {
    const source = liveData?.slots ?? [];
    return source.filter((s) => s.zurichDate === tomorrowDate);
  }, [liveData, tomorrowDate]);

  const minutesRemaining = useMemo(() => {
    if (!currentSlot) return null;
    const diffSec = Math.max(0, Math.floor((currentSlot.endEpochMs - nowMs) / 1000));
    const m = Math.floor(diffSec / 60);
    const s = diffSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }, [currentSlot, nowMs]);

  // Highlight cheapest upcoming 3-hour window on the Live chart
  const cheapest3hWindow = useMemo(() => {
    if (!rangeData || rangeData.slots.length === 0) return null;
    if (preset !== 'today' && preset !== '48h') return null;
    const res = findOptimalContiguousWindow(
      rangeData.slots,
      3,
      1,
      nowMs,
      true
    );
    if (!res) return null;
    return {
      startEpochMs: res.startSlot.startEpochMs,
      endEpochMs: res.endSlot.endEpochMs,
      label: `Best 3h window (${res.startSlot.zurichTime} CET · ${formatPrice(res.avgPriceChf, unit)} avg)`,
    };
  }, [rangeData, preset, nowMs, unit]);

  const handleExportCsv = () => {
    if (!rangeData || rangeData.slots.length === 0) return;
    const csv = buildCsvExport(rangeData.slots, region);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `primeo-${region}-${startDate}-to-${endDate}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleSelectNav = (tab: NavTab) => {
    setActiveTab(tab);
    if (tab === 'history' && (preset === 'today' || preset === '48h')) {
      setPreset('7d');
    } else if (tab === 'planner' && (preset === '7d' || preset === '30d')) {
      setPreset('48h');
    }
  };

  const currentTier = useMemo(() => {
    if (!currentSlot || !liveData) return 'standard';
    return getPriceTier(
      currentSlot.integrated,
      liveData.summary.p25,
      liveData.summary.p75
    );
  }, [currentSlot, liveData]);

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-slate-900 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-15 flex items-center justify-between gap-8">
          {/* Zone 1: Single text wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('live')}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Primeo Pulse
          </button>

          {/* Zone 2: 4 concise single-line nav links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {(
              [
                ['live', 'Live & Forecast'],
                ['history', 'Historical Analysis'],
                ['planner', 'Load Planner'],
                ['guide', 'API & Hosting'],
              ] as const
            ).map(([id, label]) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectNav(id)}
                  className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer border-b-2 ${
                    isActive
                      ? 'text-teal-800 border-teal-700'
                      : 'text-slate-600 border-transparent hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!rangeData || rangeData.slots.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium">
          {(
            [
              ['live', 'Live & Forecast'],
              ['history', 'Historical'],
              ['planner', 'Load Planner'],
              ['guide', 'API & Hosting'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => handleSelectNav(id)}
              className={`py-1 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === id ? 'text-teal-800 font-semibold' : 'text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Workspace Container */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Contextual Workspace Header & Controls */}
        <section className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span>{currentRegionInfo.municipalityNote}</span>
              <span aria-hidden="true">·</span>
              <span>{currentRegionInfo.operator}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-700">
                Zurich {zurichClock} CET
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 mt-1.5">
              {currentRegionInfo.label}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Region selector */}
            <label className="sr-only" htmlFor="region-select">
              Select Primeo Grid Region
            </label>
            <select
              id="region-select"
              value={region}
              onChange={(e) => setRegion(e.target.value as TariffRegionId)}
              className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700 cursor-pointer"
            >
              {REGIONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.shortLabel} ({r.id})
                </option>
              ))}
            </select>

            {/* Unit segmented control */}
            <div
              role="group"
              aria-label="Currency unit"
              className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-md"
            >
              <button
                type="button"
                onClick={() => setUnit('rp')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  unit === 'rp'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Rp./kWh
              </button>
              <button
                type="button"
                onClick={() => setUnit('chf')}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  unit === 'chf'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                CHF/kWh
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                fetchRangeFeed();
                fetchLiveFeed();
              }}
              aria-label="Refresh tariff data"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </section>

        {/* Error Alert (if upstream unreachable) */}
        {error && (
          <div className="bg-red-50 border border-red-200 rounded-lg px-4 py-3 flex items-start gap-3 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">Unable to load Primeo Energie tariffs</p>
              <p className="text-xs text-red-700 mt-0.5">{error}</p>
            </div>
          </div>
        )}

        {/* Primary 4-Column Live KPI Strip (always visible on Live, History, Planner) */}
        {activeTab !== 'guide' && (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* KPI 1: Current Live 15-min Slot */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Current 15-Min Price</span>
                <span className={`font-semibold ${tierTextColor(currentTier)}`}>
                  {currentSlot ? tierLabel(currentTier) : '—'}
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-3xl font-bold tracking-tight font-mono tabular-nums text-slate-900">
                  {currentSlot ? formatPriceNumber(currentSlot.integrated, unit) : '—'}
                </span>
                <span className="text-xs font-medium text-slate-500">
                  {unitSuffix(unit)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
                {currentSlot
                  ? `${currentSlot.zurichTime} slot · ${minutesRemaining ?? '—'} left`
                  : 'Waiting for live slot'}
                {nextSlot ? ` · Next ${formatPrice(nextSlot.integrated, unit)}` : ''}
              </p>
            </div>

            {/* KPI 2: Component Breakdown of Current Slot */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Current Cost Layers</span>
                <span>Dynamic Grid</span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-3xl font-bold tracking-tight font-mono tabular-nums text-teal-800">
                  {currentSlot ? formatPriceNumber(currentSlot.gridUsage, unit) : '—'}
                </span>
                <span className="text-xs font-medium text-slate-500">
                  {unitSuffix(unit)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-2 font-mono tabular-nums">
                {currentSlot
                  ? `Energy ${formatPrice(currentSlot.electricity, unit)} · Levies ${formatPrice(currentSlot.levies, unit)}`
                  : '—'}
              </p>
            </div>

            {/* KPI 3: Period Min & Cheapest Window */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Period Minimum</span>
                <span className="text-emerald-700 font-medium">Lowest slot</span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-3xl font-bold tracking-tight font-mono tabular-nums text-slate-900">
                  {rangeData?.summary.cheapestSlot
                    ? formatPriceNumber(rangeData.summary.min, unit)
                    : '—'}
                </span>
                <span className="text-xs font-medium text-slate-500">
                  {unitSuffix(unit)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-2 tabular-nums">
                {rangeData?.summary.cheapestSlot
                  ? `${formatDayMonth(rangeData.summary.cheapestSlot.zurichDate)} at ${rangeData.summary.cheapestSlot.zurichTime} CET`
                  : '—'}
              </p>
            </div>

            {/* KPI 4: Period Peak & Spread */}
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Period Peak & Spread</span>
                <span className="font-mono tabular-nums text-slate-600">
                  {rangeData ? `Δ ${formatPrice(rangeData.summary.spread, unit)}` : '—'}
                </span>
              </div>
              <div className="mt-2 flex items-baseline gap-1.5">
                <span className="text-3xl font-bold tracking-tight font-mono tabular-nums text-slate-900">
                  {rangeData?.summary.priciestSlot
                    ? formatPriceNumber(rangeData.summary.max, unit)
                    : '—'}
                </span>
                <span className="text-xs font-medium text-slate-500">
                  {unitSuffix(unit)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-2 tabular-nums">
                {rangeData?.summary.priciestSlot
                  ? `Peak ${formatDayMonth(rangeData.summary.priciestSlot.zurichDate)} ${rangeData.summary.priciestSlot.zurichTime} · Avg ${formatPrice(rangeData.summary.avg, unit)}`
                  : '—'}
              </p>
            </div>
          </section>
        )}

        {/* Date Horizon Selector Toolbar (visible on Live, History, Planner) */}
        {activeTab !== 'guide' && (
          <section className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Date range presets"
                className="inline-flex items-center p-0.5 bg-slate-200/70 rounded-md"
              >
                {(
                  [
                    ['today', 'Today (24h)'],
                    ['48h', 'Today + Tomorrow'],
                    ['7d', 'Last 7 Days'],
                    ['30d', 'Last 30 Days'],
                    ['custom', 'Custom Range'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPreset(id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      preset === id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {preset === 'custom' && (
                <div className="flex items-center gap-2 text-xs">
                  <Calendar className="w-3.5 h-3.5 text-slate-400" />
                  <input
                    type="date"
                    value={customStart}
                    max={todayDate}
                    min="2026-01-01"
                    onChange={(e) => setCustomStart(e.target.value)}
                    aria-label="Historical start date"
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono text-xs text-slate-800"
                  />
                  <span className="text-slate-400">to</span>
                  <input
                    type="date"
                    value={customEnd}
                    max={tomorrowDate}
                    min="2026-01-01"
                    onChange={(e) => setCustomEnd(e.target.value)}
                    aria-label="Historical end date"
                    className="px-2.5 py-1.5 bg-white border border-slate-200 rounded-md font-mono text-xs text-slate-800"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
              <span>
                Day-ahead ({formatShortDate(tomorrowDate)}):{' '}
                <strong
                  className={
                    tomorrowOnlySlots.length > 0
                      ? 'text-emerald-700 font-medium'
                      : 'text-amber-700 font-medium'
                  }
                >
                  {tomorrowOnlySlots.length > 0
                    ? `Published (${tomorrowOnlySlots.length} slots)`
                    : 'Publishes by 18:00 CET'}
                </strong>
              </span>
              {rangeData?.publicationTimestamp && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Updated {rangeData.publicationTimestamp.slice(0, 16).replace('T', ' ')} CET
                  </span>
                </>
              )}
            </div>
          </section>
        )}

        {/* Active View Content */}
        {activeTab === 'live' && (
          <div className="space-y-6">
            <PriceTimelineChart
              slots={rangeData?.slots ?? []}
              unit={unit}
              averageChf={rangeData?.summary.avg ?? 0}
              p25Chf={rangeData?.summary.p25 ?? 0}
              p75Chf={rangeData?.summary.p75 ?? 0}
              nowMs={nowMs}
              highlightedWindow={cheapest3hWindow}
              loading={loading}
            />

            {/* Today vs Tomorrow Quick Summary Table */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6">
                <h2 className="text-base font-semibold text-slate-900">
                  Today vs. Tomorrow Summary ({region})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Side-by-side daily statistics from the live Primeo Energie feed.
                </p>

                <div className="overflow-x-auto mt-4">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                        <th className="py-2 pr-3">Day</th>
                        <th className="py-2 px-3 text-right">Min</th>
                        <th className="py-2 px-3 text-right">Average</th>
                        <th className="py-2 px-3 text-right">Max</th>
                        <th className="py-2 pl-3 text-right">Spread</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                      {[
                        { label: `Today (${formatDayMonth(todayDate)})`, list: todayOnlySlots },
                        { label: `Tomorrow (${formatDayMonth(tomorrowDate)})`, list: tomorrowOnlySlots },
                      ].map(({ label, list }) => {
                        if (list.length === 0) {
                          return (
                            <tr key={label}>
                              <td className="py-3 pr-3 font-sans text-slate-700 font-medium">
                                {label}
                              </td>
                              <td colSpan={4} className="py-3 pl-3 text-right font-sans text-slate-400">
                                Available after 18:00 CET
                              </td>
                            </tr>
                          );
                        }
                        const vals = list.map((s) => s.integrated);
                        const min = Math.min(...vals);
                        const max = Math.max(...vals);
                        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
                        return (
                          <tr key={label}>
                            <td className="py-3 pr-3 font-sans text-slate-900 font-medium">
                              {label}
                            </td>
                            <td className="py-3 px-3 text-right text-emerald-700 font-medium">
                              {formatPrice(min, unit)}
                            </td>
                            <td className="py-3 px-3 text-right text-slate-900 font-semibold">
                              {formatPrice(avg, unit)}
                            </td>
                            <td className="py-3 px-3 text-right text-red-700 font-medium">
                              {formatPrice(max, unit)}
                            </td>
                            <td className="py-3 pl-3 text-right text-slate-600">
                              {formatPrice(max - min, unit)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Actionable Guidance Card */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 sm:p-6 flex flex-col justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Wangen bei Olten Tariff Notes
                  </h2>
                  <p className="text-xs text-slate-600 mt-2 leading-relaxed">
                    {currentRegionInfo.description} Every 15-minute bar reflects the official <strong>integrated</strong> end-customer rate (dynamic grid usage + fixed federal levies + energy tariff).
                  </p>
                  <div className="mt-4 pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-600">
                    <p>
                      <strong className="text-slate-900">Want historical trends?</strong> Switch to{' '}
                      <button
                        type="button"
                        onClick={() => handleSelectNav('history')}
                        className="text-teal-800 underline underline-offset-2 font-medium cursor-pointer"
                      >
                        Historical Analysis
                      </button>{' '}
                      or choose Last 30 Days / Custom Range above.
                    </p>
                    <p>
                      <strong className="text-slate-900">Planning EV charging or heat pump boosts?</strong> Open{' '}
                      <button
                        type="button"
                        onClick={() => handleSelectNav('planner')}
                        className="text-teal-800 underline underline-offset-2 font-medium cursor-pointer"
                      >
                        Load Planner
                      </button>{' '}
                      to calculate exact CHF savings.
                    </p>
                    <p>
                      <strong className="text-slate-900">Deploying this app 24/7?</strong> See{' '}
                      <button
                        type="button"
                        onClick={() => handleSelectNav('guide')}
                        className="text-teal-800 underline underline-offset-2 font-medium cursor-pointer"
                      >
                        API & Hosting
                      </button>{' '}
                      for Cloud Run, Home Assistant, and direct API integration.
                    </p>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {activeTab === 'history' && (
          <div className="space-y-6">
            <PriceTimelineChart
              slots={rangeData?.slots ?? []}
              unit={unit}
              averageChf={rangeData?.summary.avg ?? 0}
              p25Chf={rangeData?.summary.p25 ?? 0}
              p75Chf={rangeData?.summary.p75 ?? 0}
              nowMs={nowMs}
              loading={loading}
            />
            <HistoricalAnalytics
              slots={rangeData?.slots ?? []}
              unit={unit}
              p25Chf={rangeData?.summary.p25 ?? 0}
              p75Chf={rangeData?.summary.p75 ?? 0}
              startDate={startDate}
              endDate={endDate}
              loading={loading}
            />
          </div>
        )}

        {activeTab === 'planner' && (
          <LoadPlanner
            slots={rangeData?.slots ?? []}
            unit={unit}
            nowMs={nowMs}
            loading={loading}
          />
        )}

        {activeTab === 'guide' && (
          <ApiAndHostingGuide
            region={region}
            todayDate={todayDate}
            tomorrowDate={tomorrowDate}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-500">
          <span>
            Live public tariff data sourced from tarife.primeo-energie.ch · Region {region}
          </span>
          <span>All timestamps displayed in Europe/Zurich (CET/CEST)</span>
        </div>
      </footer>
    </div>
  );
}
