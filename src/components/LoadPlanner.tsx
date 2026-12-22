import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { PriceUnit, TariffSlot } from '../types/tariff';
import {
  findOptimalContiguousWindow,
  formatDayMonth,
  formatPrice,
  unitSuffix,
} from '../utils/tariffUtils';

interface LoadPlannerProps {
  slots: TariffSlot[];
  unit: PriceUnit;
  nowMs: number;
  loading: boolean;
}

interface AppliancePreset {
  id: string;
  name: string;
  powerKw: number;
  durationHours: number;
  cyclesPerWeek: number;
  note: string;
}

const PRESETS: AppliancePreset[] = [
  {
    id: 'ev',
    name: 'EV Wallbox (11 kW)',
    powerKw: 11,
    durationHours: 3,
    cyclesPerWeek: 3,
    note: '33 kWh session (~180 km range)',
  },
  {
    id: 'heatpump',
    name: 'Heat Pump / DHW Boost',
    powerKw: 3.0,
    durationHours: 3,
    cyclesPerWeek: 7,
    note: 'Thermal buffer & hot water tank',
  },
  {
    id: 'battery',
    name: 'Home Battery Charge',
    powerKw: 5.0,
    durationHours: 2,
    cyclesPerWeek: 5,
    note: '10 kWh winter grid arbitrage',
  },
  {
    id: 'laundry',
    name: 'Washer + Heat-Pump Dryer',
    powerKw: 2.0,
    durationHours: 2.5,
    cyclesPerWeek: 4,
    note: '5 kWh combined laundry cycle',
  },
  {
    id: 'dishwasher',
    name: 'Dishwasher (Eco Cycle)',
    powerKw: 1.2,
    durationHours: 2.5,
    cyclesPerWeek: 5,
    note: '3 kWh standard cycle',
  },
];

export default function LoadPlanner({
  slots,
  unit,
  nowMs,
  loading,
}: LoadPlannerProps) {
  const [selectedPreset, setSelectedPreset] = useState<string>('ev');
  const [powerKw, setPowerKw] = useState<number>(11);
  const [durationHours, setDurationHours] = useState<number>(3);
  const [cyclesPerWeek, setCyclesPerWeek] = useState<number>(3);
  const [onlyFuture, setOnlyFuture] = useState<boolean>(true);

  const multiplier = unit === 'rp' ? 100 : 1;

  const handleSelectPreset = (preset: AppliancePreset) => {
    setSelectedPreset(preset.id);
    setPowerKw(preset.powerKw);
    setDurationHours(preset.durationHours);
    setCyclesPerWeek(preset.cyclesPerWeek);
  };

  const optimal = useMemo(() => {
    const res = findOptimalContiguousWindow(
      slots,
      durationHours,
      powerKw,
      nowMs,
      onlyFuture
    );
    if (!res && onlyFuture) {
      // Fallback to full range if all slots in selected range are in the past
      return findOptimalContiguousWindow(slots, durationHours, powerKw, nowMs, false);
    }
    return res;
  }, [slots, durationHours, powerKw, nowMs, onlyFuture]);

  const futureAvailable = useMemo(() => {
    const needed = Math.max(1, Math.round(durationHours * 4));
    return slots.filter((s) => s.endEpochMs > nowMs).length >= needed;
  }, [slots, durationHours, nowMs]);

  // Display up to 48 hours (192 slots) in the planner bar visualization
  const chartSlots = useMemo(() => {
    const relevant =
      onlyFuture && futureAvailable
        ? slots.filter((s) => s.endEpochMs > nowMs)
        : slots;
    const capped = relevant.slice(0, 192);
    return capped.map((s) => ({
      axisLabel: `${s.zurichDate.slice(5)} ${s.zurichTime}`,
      time: s.zurichTime,
      date: formatDayMonth(s.zurichDate),
      priceScaled: Number((s.integrated * multiplier).toFixed(unit === 'rp' ? 2 : 4)),
      rawChf: s.integrated,
      isOptimal: optimal ? optimal.slotIndices.has(s.startEpochMs) : false,
    }));
  }, [slots, onlyFuture, futureAvailable, nowMs, multiplier, unit, optimal]);

  const totalKwh = powerKw * durationHours;
  const annualVsPeakChf = optimal ? optimal.savingsVsPeakChf * cyclesPerWeek * 52 : 0;

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-6 h-[420px] animate-pulse" />
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left Controls */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Smart Load-Shift Optimizer
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Finds the exact lowest-cost contiguous operating window across the active Primeo tariff horizon.
            </p>

            {/* Preset Selector Buttons */}
            <div className="mt-5">
              <p className="text-xs font-medium text-slate-700 mb-2">
                Household load presets
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {PRESETS.map((preset) => {
                  const active = selectedPreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => handleSelectPreset(preset)}
                      className={`text-left px-3 py-2.5 rounded-md border transition-colors cursor-pointer ${
                        active
                          ? 'border-teal-700 bg-teal-50/50 text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <span className="block text-xs font-semibold truncate">
                        {preset.name}
                      </span>
                      <span className="block text-[11px] text-slate-500 mt-0.5 truncate">
                        {preset.note}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Sliders */}
            <div className="mt-6 space-y-4 pt-5 border-t border-slate-100">
              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <label htmlFor="power-slider" className="text-slate-600 font-medium">
                    Load Power
                  </label>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {powerKw.toFixed(1)} kW
                  </span>
                </div>
                <input
                  id="power-slider"
                  type="range"
                  min={0.5}
                  max={22}
                  step={0.5}
                  value={powerKw}
                  onChange={(e) => {
                    setSelectedPreset('custom');
                    setPowerKw(Number(e.target.value));
                  }}
                  className="w-full accent-teal-700 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <label htmlFor="duration-slider" className="text-slate-600 font-medium">
                    Continuous Run Duration
                  </label>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {durationHours.toFixed(1)} h ({totalKwh.toFixed(1)} kWh)
                  </span>
                </div>
                <input
                  id="duration-slider"
                  type="range"
                  min={0.5}
                  max={8}
                  step={0.5}
                  value={durationHours}
                  onChange={(e) => {
                    setSelectedPreset('custom');
                    setDurationHours(Number(e.target.value));
                  }}
                  className="w-full accent-teal-700 cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1.5">
                  <label htmlFor="cycles-slider" className="text-slate-600 font-medium">
                    Frequency
                  </label>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {cyclesPerWeek}× / week
                  </span>
                </div>
                <input
                  id="cycles-slider"
                  type="range"
                  min={1}
                  max={14}
                  step={1}
                  value={cyclesPerWeek}
                  onChange={(e) => setCyclesPerWeek(Number(e.target.value))}
                  className="w-full accent-teal-700 cursor-pointer"
                />
              </div>
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between text-xs">
            <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyFuture}
                onChange={(e) => setOnlyFuture(e.target.checked)}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-700"
              />
              <span>Upcoming slots only</span>
            </label>
            {onlyFuture && !futureAvailable && (
              <span className="text-amber-700">Historical range active</span>
            )}
          </div>
        </section>

        {/* Right Recommendation & Cost Breakdown */}
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-5 sm:p-6 flex flex-col justify-between">
          {optimal ? (
            <>
              <div>
                <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-2 pb-4 border-b border-slate-100">
                  <div>
                    <p className="text-xs font-medium text-teal-700">
                      Recommended Operating Window
                    </p>
                    <h3 className="text-2xl font-bold text-slate-900 mt-1 font-mono tabular-nums">
                      {optimal.startSlot.zurichTime} –{' '}
                      {new Intl.DateTimeFormat('en-GB', {
                        timeZone: 'Europe/Zurich',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                      }).format(new Date(optimal.endSlot.endEpochMs))}{' '}
                      CET
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {formatDayMonth(optimal.startSlot.zurichDate)} · Average{' '}
                      <span className="font-mono tabular-nums text-slate-800 font-medium">
                        {formatPrice(optimal.avgPriceChf, unit)}/kWh
                      </span>
                    </p>
                  </div>

                  <div className="sm:text-right">
                    <p className="text-xs text-slate-500">Session Energy Cost</p>
                    <p className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                      CHF {optimal.totalCostChf.toFixed(2)}
                    </p>
                    <p className="text-xs text-emerald-700 font-medium tabular-nums">
                      Saves CHF {optimal.savingsVsPeakChf.toFixed(2)} vs peak
                    </p>
                  </div>
                </div>

                {/* Comparison Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-5 border-b border-slate-100">
                  <div>
                    <p className="text-xs text-slate-500">If Started Right Now</p>
                    <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-1">
                      {optimal.nowCostChf !== null
                        ? `CHF ${optimal.nowCostChf.toFixed(2)}`
                        : 'Outside horizon'}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {optimal.savingsVsNowChf !== null
                        ? optimal.savingsVsNowChf > 0.005
                          ? `Waiting saves CHF ${optimal.savingsVsNowChf.toFixed(2)}`
                          : 'Right now is already optimal'
                        : 'Switch to Today + Tomorrow'}
                    </p>
                  </div>

                  <div>
                    <p className="text-xs text-slate-500">Worst Peak Window</p>
                    <p className="text-lg font-semibold font-mono tabular-nums text-red-700 mt-1">
                      CHF {optimal.peakCostChf.toFixed(2)}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {optimal.peakCostChf > 0
                        ? `${Math.round((optimal.savingsVsPeakChf / optimal.peakCostChf) * 100)}% reduction by shifting`
                        : '—'}
                    </p>
                  </div>

                  <div>
                    <p className="text-xs text-slate-500">Est. Annual Peak Avoidance</p>
                    <p className="text-lg font-semibold font-mono tabular-nums text-emerald-700 mt-1">
                      CHF {annualVsPeakChf.toFixed(0)} / yr
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      At {cyclesPerWeek}×/week ({Math.round(totalKwh * cyclesPerWeek * 52).toLocaleString()} kWh/yr)
                    </p>
                  </div>
                </div>
              </div>

              {/* Window Bar Visualization */}
              <div className="pt-5">
                <div className="flex items-center justify-between text-xs text-slate-500 mb-2">
                  <span>15-minute slot comparison ({unitSuffix(unit)})</span>
                  <span className="inline-flex items-center gap-1.5 text-teal-800 font-medium">
                    <span className="w-2.5 h-2.5 bg-teal-700 inline-block rounded-xs" />
                    Optimal window highlighted
                  </span>
                </div>
                <div className="h-[190px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartSlots} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                      <XAxis
                        dataKey="axisLabel"
                        tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        tickLine={false}
                        axisLine={{ stroke: '#E2E8F0' }}
                        minTickGap={34}
                      />
                      <YAxis
                        tick={{ fill: '#64748B', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                        tickLine={false}
                        axisLine={false}
                        width={40}
                      />
                      <Tooltip
                        cursor={{ fill: '#F1F5F9' }}
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const item = payload[0].payload as (typeof chartSlots)[number];
                          return (
                            <div className="bg-white border border-slate-200 rounded-md shadow-sm p-2.5 text-xs font-mono tabular-nums">
                              <p className="font-sans font-semibold text-slate-900">
                                {item.date} · {item.time} CET
                              </p>
                              <p className="text-slate-700 mt-0.5">
                                {formatPrice(item.rawChf, unit)}/kWh
                              </p>
                              {item.isOptimal && (
                                <p className="font-sans text-teal-700 font-medium mt-0.5">
                                  Inside optimal run window
                                </p>
                              )}
                            </div>
                          );
                        }}
                      />
                      <Bar dataKey="priceScaled" isAnimationActive={false}>
                        {chartSlots.map((entry, idx) => (
                          <Cell
                            key={`slot-${idx}`}
                            fill={entry.isOptimal ? '#0F766E' : '#CBD5E1'}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </>
          ) : (
            <div className="py-12 text-center">
              <p className="text-sm font-medium text-slate-800">
                Not enough intervals loaded to schedule a {durationHours}h window
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Select Today + Tomorrow or reduce the run duration.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
