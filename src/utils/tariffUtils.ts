import type { PriceTier, PriceUnit, TariffSlot } from '../types/tariff';

export function formatPrice(chfPerKwh: number, unit: PriceUnit): string {
  if (!Number.isFinite(chfPerKwh)) return '—';
  if (unit === 'rp') {
    return `${(chfPerKwh * 100).toFixed(2)} Rp.`;
  }
  return `CHF ${chfPerKwh.toFixed(4)}`;
}

export function formatPriceNumber(chfPerKwh: number, unit: PriceUnit): string {
  if (!Number.isFinite(chfPerKwh)) return '—';
  if (unit === 'rp') {
    return (chfPerKwh * 100).toFixed(2);
  }
  return chfPerKwh.toFixed(4);
}

export function unitSuffix(unit: PriceUnit): string {
  return unit === 'rp' ? 'Rp./kWh' : 'CHF/kWh';
}

export function getPriceTier(
  value: number,
  p25: number,
  p75: number
): PriceTier {
  if (value <= p25) return 'low';
  if (value >= p75) return 'peak';
  return 'standard';
}

export function tierLabel(tier: PriceTier): string {
  switch (tier) {
    case 'low':
      return 'Low tariff';
    case 'peak':
      return 'Peak tariff';
    default:
      return 'Standard';
  }
}

export function tierTextColor(tier: PriceTier): string {
  switch (tier) {
    case 'low':
      return 'text-emerald-700';
    case 'peak':
      return 'text-red-700';
    default:
      return 'text-amber-700';
  }
}

export function getZurichTodayString(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Zurich',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function getZurichClockString(): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Zurich',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(new Date());
}

export function shiftCalendarDate(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = utc.getUTCFullYear();
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('en-CH', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatDayMonth(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('en-CH', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  }).format(dt);
}

export function findCurrentSlot(slots: TariffSlot[], nowMs: number): TariffSlot | null {
  return (
    slots.find((s) => nowMs >= s.startEpochMs && nowMs < s.endEpochMs) ?? null
  );
}

export interface HourlyBucket {
  hour: number;
  label: string;
  avgIntegrated: number;
  avgGridUsage: number;
  avgElectricity: number;
  avgLevies: number;
  minIntegrated: number;
  maxIntegrated: number;
  samples: number;
}

export function computeHourlyProfile(slots: TariffSlot[]): HourlyBucket[] {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    sumInt: 0,
    sumGrid: 0,
    sumElec: 0,
    sumLevies: 0,
    min: Infinity,
    max: -Infinity,
    count: 0,
  }));

  for (const s of slots) {
    const b = buckets[s.zurichHour];
    if (!b) continue;
    b.sumInt += s.integrated;
    b.sumGrid += s.gridUsage;
    b.sumElec += s.electricity;
    b.sumLevies += s.levies;
    if (s.integrated < b.min) b.min = s.integrated;
    if (s.integrated > b.max) b.max = s.integrated;
    b.count += 1;
  }

  return buckets.map((b) => ({
    hour: b.hour,
    label: `${String(b.hour).padStart(2, '0')}:00`,
    avgIntegrated: b.count ? b.sumInt / b.count : 0,
    avgGridUsage: b.count ? b.sumGrid / b.count : 0,
    avgElectricity: b.count ? b.sumElec / b.count : 0,
    avgLevies: b.count ? b.sumLevies / b.count : 0,
    minIntegrated: b.count ? b.min : 0,
    maxIntegrated: b.count ? b.max : 0,
    samples: b.count,
  }));
}

export interface DailyAggregate {
  date: string;
  label: string;
  min: number;
  avg: number;
  max: number;
  spread: number;
  avgGridUsage: number;
  avgElectricity: number;
  slotCount: number;
}

export function computeDailyAggregates(slots: TariffSlot[]): DailyAggregate[] {
  const map = new Map<
    string,
    {
      min: number;
      max: number;
      sum: number;
      sumGrid: number;
      sumElec: number;
      count: number;
    }
  >();

  for (const s of slots) {
    const existing = map.get(s.zurichDate);
    if (!existing) {
      map.set(s.zurichDate, {
        min: s.integrated,
        max: s.integrated,
        sum: s.integrated,
        sumGrid: s.gridUsage,
        sumElec: s.electricity,
        count: 1,
      });
    } else {
      if (s.integrated < existing.min) existing.min = s.integrated;
      if (s.integrated > existing.max) existing.max = s.integrated;
      existing.sum += s.integrated;
      existing.sumGrid += s.gridUsage;
      existing.sumElec += s.electricity;
      existing.count += 1;
    }
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, agg]) => ({
      date,
      label: formatDayMonth(date),
      min: agg.min,
      avg: agg.sum / agg.count,
      max: agg.max,
      spread: agg.max - agg.min,
      avgGridUsage: agg.sumGrid / agg.count,
      avgElectricity: agg.sumElec / agg.count,
      slotCount: agg.count,
    }));
}

export interface OptimalWindowResult {
  startSlot: TariffSlot;
  endSlot: TariffSlot;
  avgPriceChf: number;
  totalCostChf: number;
  nowCostChf: number | null;
  peakCostChf: number;
  savingsVsNowChf: number | null;
  savingsVsPeakChf: number;
  slotIndices: Set<number>;
}

export function findOptimalContiguousWindow(
  slots: TariffSlot[],
  durationHours: number,
  powerKw: number,
  nowMs: number,
  onlyFuture: boolean
): OptimalWindowResult | null {
  const slotsNeeded = Math.max(1, Math.round(durationHours * 4));
  const candidateSlots = onlyFuture
    ? slots.filter((s) => s.endEpochMs > nowMs)
    : slots;

  if (candidateSlots.length < slotsNeeded) return null;

  const kwhPerSlot = powerKw * 0.25;
  let bestStartIdx = 0;
  let bestSum = Infinity;
  let worstSum = -Infinity;

  let windowSum = 0;
  for (let i = 0; i < slotsNeeded; i++) {
    windowSum += candidateSlots[i].integrated;
  }
  bestSum = windowSum;
  worstSum = windowSum;

  for (let i = slotsNeeded; i < candidateSlots.length; i++) {
    windowSum += candidateSlots[i].integrated - candidateSlots[i - slotsNeeded].integrated;
    if (windowSum < bestSum) {
      bestSum = windowSum;
      bestStartIdx = i - slotsNeeded + 1;
    }
    if (windowSum > worstSum) {
      worstSum = windowSum;
    }
  }

  // Cost if starting right now
  let nowCostChf: number | null = null;
  const nowStartIdx = candidateSlots.findIndex(
    (s) => nowMs >= s.startEpochMs && nowMs < s.endEpochMs
  );
  if (nowStartIdx !== -1 && nowStartIdx + slotsNeeded <= candidateSlots.length) {
    let nowSum = 0;
    for (let i = nowStartIdx; i < nowStartIdx + slotsNeeded; i++) {
      nowSum += candidateSlots[i].integrated;
    }
    nowCostChf = nowSum * kwhPerSlot;
  }

  const totalCostChf = bestSum * kwhPerSlot;
  const peakCostChf = worstSum * kwhPerSlot;
  const slotIndices = new Set<number>();
  for (let i = bestStartIdx; i < bestStartIdx + slotsNeeded; i++) {
    slotIndices.add(candidateSlots[i].startEpochMs);
  }

  return {
    startSlot: candidateSlots[bestStartIdx],
    endSlot: candidateSlots[bestStartIdx + slotsNeeded - 1],
    avgPriceChf: bestSum / slotsNeeded,
    totalCostChf,
    nowCostChf,
    peakCostChf,
    savingsVsNowChf: nowCostChf !== null ? Math.max(0, nowCostChf - totalCostChf) : null,
    savingsVsPeakChf: Math.max(0, peakCostChf - totalCostChf),
    slotIndices,
  };
}

export function buildCsvExport(slots: TariffSlot[], region: string): string {
  const header = [
    'Region',
    'Start (Europe/Zurich)',
    'End (Europe/Zurich)',
    'Date',
    'Time',
    'Total Integrated (CHF/kWh)',
    'Total Integrated (Rp./kWh)',
    'Dynamic Grid Usage (CHF/kWh)',
    'Fixed Grid & Levies (CHF/kWh)',
    'Energy Component (CHF/kWh)',
  ];

  const rows = slots.map((s) => [
    region,
    s.startTimestamp,
    s.endTimestamp,
    s.zurichDate,
    s.zurichTime,
    s.integrated.toFixed(4),
    (s.integrated * 100).toFixed(2),
    s.gridUsage.toFixed(4),
    s.levies.toFixed(4),
    s.electricity.toFixed(4),
  ]);

  return [header, ...rows].map((r) => r.join(',')).join('\n');
}
