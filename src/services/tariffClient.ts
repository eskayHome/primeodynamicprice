import type { TariffApiResponse, TariffRegionId, TariffSlot } from '../types/tariff';

const PRIMEO_API_BASE = 'https://tarife.primeo-energie.ch/api/v1/tariffs';
const ALLOWED_REGIONS = new Set<TariffRegionId>([
  'NetzDynamischAVAG',
  'NetzDynamisch',
  'NetzDynamischELAG',
]);
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CACHE_ENTRIES = 100;

interface PrimeoValueItem {
  unit: string;
  value: number;
}

interface PrimeoRawSlot {
  start_timestamp: string;
  end_timestamp: string;
  grid: PrimeoValueItem[] | null;
  grid_usage: PrimeoValueItem[] | null;
  electricity: PrimeoValueItem[] | null;
  integrated: PrimeoValueItem[] | null;
}

interface PrimeoRawResponse {
  publication_timestamp?: string | null;
  prices?: PrimeoRawSlot[];
}

interface CachedEntry {
  expiresAt: number;
  payload: TariffApiResponse;
}

const memoryCache = new Map<string, CachedEntry>();

const zurichDateFmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Zurich',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const zurichTimeFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Zurich',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const zurichOffsetFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Zurich',
  timeZoneName: 'shortOffset',
});

function getZurichOffsetString(dateStr: string): string {
  const probe = new Date(`${dateStr}T12:00:00Z`);
  const parts = zurichOffsetFmt.formatToParts(probe);
  const tzName = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+1';
  const match = tzName.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!match) return '+01:00';
  const sign = match[1];
  const hours = match[2].padStart(2, '0');
  const mins = (match[3] ?? '00').padStart(2, '0');
  return `${sign}${hours}:${mins}`;
}

function toZurichIso(input: string): string {
  const trimmed = input.trim();
  if (DATE_ONLY_REGEX.test(trimmed)) {
    return `${trimmed}T00:00:00${getZurichOffsetString(trimmed)}`;
  }
  return trimmed;
}

function extractValue(items: PrimeoValueItem[] | null | undefined): number {
  if (!Array.isArray(items) || items.length === 0) return 0;
  const val = Number(items[0]?.value);
  return Number.isFinite(val) ? val : 0;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function setBoundedCache(key: string, payload: TariffApiResponse, ttlMs: number): void {
  if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest) memoryCache.delete(oldest);
  }
  memoryCache.set(key, {
    expiresAt: Date.now() + ttlMs,
    payload,
  });
}

function shouldPreferDirectApi(): boolean {
  if (import.meta.env.VITE_STATIC_MODE === 'true') {
    return true;
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host.endsWith('.github.io')) {
      return true;
    }
  }
  return false;
}

async function fetchPrimeoChunkDirect(
  startIso: string,
  endIso: string,
  region: TariffRegionId,
  signal?: AbortSignal
): Promise<{ publicationTimestamp: string | null; slots: TariffSlot[] }> {
  const params = new URLSearchParams({
    start_timestamp: startIso,
    end_timestamp: endIso,
    tariff_name: region,
  });

  // Simple GET with no custom headers to avoid unnecessary CORS preflight
  const response = await fetch(`${PRIMEO_API_BASE}?${params.toString()}`, {
    method: 'GET',
    credentials: 'omit',
    signal,
  });

  if (!response.ok) {
    if (response.status === 404 || response.status === 400) {
      return { publicationTimestamp: null, slots: [] };
    }
    throw new Error(`Primeo Energie API returned HTTP ${response.status}`);
  }

  const raw = (await response.json()) as PrimeoRawResponse;
  const prices = Array.isArray(raw.prices) ? raw.prices : [];

  const slots: TariffSlot[] = [];
  for (const item of prices) {
    const startMs = Date.parse(item.start_timestamp);
    const endMs = Date.parse(item.end_timestamp);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;

    const integrated = round4(extractValue(item.integrated));
    const electricity = round4(extractValue(item.electricity));
    const grid = round4(extractValue(item.grid));
    const gridUsage = round4(extractValue(item.grid_usage));
    const levies = round4(Math.max(0, grid - gridUsage));

    const startDate = new Date(startMs);
    const zurichDate = zurichDateFmt.format(startDate);
    const zurichTime = zurichTimeFmt.format(startDate);
    const zurichHour = Number(zurichTime.slice(0, 2));

    slots.push({
      startTimestamp: item.start_timestamp,
      endTimestamp: item.end_timestamp,
      startEpochMs: startMs,
      endEpochMs: endMs,
      zurichDate,
      zurichTime,
      zurichHour: Number.isFinite(zurichHour) ? zurichHour : 0,
      integrated,
      electricity,
      grid,
      gridUsage,
      levies,
    });
  }

  return {
    publicationTimestamp: raw.publication_timestamp ?? null,
    slots,
  };
}

async function fetchDirectTariffRange(
  startDate: string,
  endDate: string,
  region: TariffRegionId,
  signal?: AbortSignal
): Promise<TariffApiResponse> {
  if (!ALLOWED_REGIONS.has(region)) {
    throw new Error(`Unsupported Primeo region: ${region}`);
  }

  const startIso = toZurichIso(startDate);
  const endIso = toZurichIso(endDate);
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new Error('End date must be after start date.');
  }

  const cacheKey = `direct|${region}|${startIso}|${endIso}`;
  const cached = memoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { ...cached.payload, cached: true };
  }

  const totalDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
  let allSlots: TariffSlot[] = [];
  let latestPublication: string | null = null;

  if (totalDays <= 31) {
    const chunk = await fetchPrimeoChunkDirect(startIso, endIso, region, signal);
    allSlots = chunk.slots;
    latestPublication = chunk.publicationTimestamp;
  } else {
    const chunkMs = 30 * 24 * 60 * 60 * 1000;
    const chunks: Array<{ s: string; e: string }> = [];
    let cursor = startMs;
    while (cursor < endMs) {
      const next = Math.min(cursor + chunkMs, endMs);
      const sDate = zurichDateFmt.format(new Date(cursor));
      const eDate = zurichDateFmt.format(new Date(next));
      chunks.push({
        s: cursor === startMs ? startIso : `${sDate}T00:00:00${getZurichOffsetString(sDate)}`,
        e: next === endMs ? endIso : `${eDate}T00:00:00${getZurichOffsetString(eDate)}`,
      });
      cursor = next;
    }

    const results = await Promise.all(
      chunks.map((c) => fetchPrimeoChunkDirect(c.s, c.e, region, signal))
    );

    const seen = new Set<number>();
    for (const r of results) {
      if (r.publicationTimestamp && (!latestPublication || r.publicationTimestamp > latestPublication)) {
        latestPublication = r.publicationTimestamp;
      }
      for (const s of r.slots) {
        if (!seen.has(s.startEpochMs)) {
          seen.add(s.startEpochMs);
          allSlots.push(s);
        }
      }
    }
    allSlots.sort((a, b) => a.startEpochMs - b.startEpochMs);
  }

  const sortedValues = allSlots.map((s) => s.integrated).sort((a, b) => a - b);
  let cheapestSlot: TariffSlot | null = null;
  let priciestSlot: TariffSlot | null = null;
  let sum = 0;

  for (const s of allSlots) {
    sum += s.integrated;
    if (!cheapestSlot || s.integrated < cheapestSlot.integrated) cheapestSlot = s;
    if (!priciestSlot || s.integrated > priciestSlot.integrated) priciestSlot = s;
  }

  const count = allSlots.length;
  const min = count > 0 ? sortedValues[0] : 0;
  const max = count > 0 ? sortedValues[count - 1] : 0;

  const payload: TariffApiResponse = {
    region,
    publicationTimestamp: latestPublication,
    start: startIso,
    end: endIso,
    slotCount: count,
    cached: false,
    slots: allSlots,
    summary: {
      min,
      max,
      avg: count > 0 ? round4(sum / count) : 0,
      median: count > 0 ? round4(percentile(sortedValues, 0.5)) : 0,
      spread: round4(max - min),
      p25: count > 0 ? round4(percentile(sortedValues, 0.25)) : 0,
      p75: count > 0 ? round4(percentile(sortedValues, 0.75)) : 0,
      cheapestSlot,
      priciestSlot,
    },
  };

  const twoDaysAgoMs = Date.now() - 2 * 24 * 60 * 60 * 1000;
  const ttlMs = endMs < twoDaysAgoMs ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000;
  setBoundedCache(cacheKey, payload, ttlMs);

  return payload;
}

export async function fetchTariffRange(
  startDate: string,
  endDate: string,
  region: TariffRegionId,
  signal?: AbortSignal
): Promise<TariffApiResponse> {
  if (shouldPreferDirectApi()) {
    return fetchDirectTariffRange(startDate, endDate, region, signal);
  }

  // Try the local/Cloud Run backend proxy first; seamlessly fall back to direct
  // browser fetch when deployed on static hosts like GitHub Pages.
  try {
    const res = await fetch(
      `./api/tariffs?start=${encodeURIComponent(startDate)}&end=${encodeURIComponent(
        endDate
      )}&region=${encodeURIComponent(region)}`,
      { signal }
    );
    const contentType = res.headers.get('content-type') ?? '';
    if (res.ok && contentType.includes('application/json')) {
      return (await res.json()) as TariffApiResponse;
    }
    if (res.status === 404 || res.status === 405 || !contentType.includes('application/json')) {
      return fetchDirectTariffRange(startDate, endDate, region, signal);
    }
    const errJson = await res.json().catch(() => null);
    throw new Error(errJson?.error || `Failed to load tariffs (HTTP ${res.status})`);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    // If proxy is unreachable (e.g. static hosting), fall back to direct Primeo API
    return fetchDirectTariffRange(startDate, endDate, region, signal);
  }
}

export interface CompareApiResponse {
  start: string;
  end: string;
  regions: TariffApiResponse[];
}

export async function fetchTariffCompare(
  startDate: string,
  endDate: string,
  signal?: AbortSignal
): Promise<CompareApiResponse> {
  const fetchDirectCompare = async (): Promise<CompareApiResponse> => {
    const regions: TariffRegionId[] = [
      'NetzDynamischAVAG',
      'NetzDynamisch',
      'NetzDynamischELAG',
    ];
    const results = await Promise.all(
      regions.map((r) => fetchDirectTariffRange(startDate, endDate, r, signal))
    );
    return { start: startDate, end: endDate, regions: results };
  };

  if (shouldPreferDirectApi()) {
    return fetchDirectCompare();
  }

  try {
    const res = await fetch(
      `./api/tariffs/compare?start=${encodeURIComponent(startDate)}&end=${encodeURIComponent(
        endDate
      )}`,
      { signal }
    );
    const contentType = res.headers.get('content-type') ?? '';
    if (res.ok && contentType.includes('application/json')) {
      return (await res.json()) as CompareApiResponse;
    }
    return fetchDirectCompare();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return fetchDirectCompare();
  }
}
