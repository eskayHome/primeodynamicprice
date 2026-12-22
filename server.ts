import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_REGIONS = new Set([
  'NetzDynamischAVAG',
  'NetzDynamisch',
  'NetzDynamischELAG',
]);

const PRIMEO_API_BASE = 'https://tarife.primeo-energie.ch/api/v1/tariffs';
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TS_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}([+-]\d{2}:\d{2}|Z)$/;
const MAX_RANGE_DAYS = 92;
const MAX_CACHE_ENTRIES = 150;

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
  feed_in?: PrimeoValueItem[] | null;
}

interface PrimeoRawResponse {
  publication_timestamp?: string | null;
  tariff_name?: string;
  prices?: PrimeoRawSlot[];
}

interface NormalizedSlot {
  startTimestamp: string;
  endTimestamp: string;
  startEpochMs: number;
  endEpochMs: number;
  zurichDate: string;
  zurichTime: string;
  zurichHour: number;
  integrated: number;
  electricity: number;
  grid: number;
  gridUsage: number;
  levies: number;
}

interface CachedEntry {
  expiresAt: number;
  payload: unknown;
}

const cache = new Map<string, CachedEntry>();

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
  // Determine CET (+01:00) or CEST (+02:00) for noon on that calendar day in Europe/Zurich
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

function normalizeTimestampInput(input: string): string | null {
  const trimmed = input.trim();
  if (DATE_ONLY_REGEX.test(trimmed)) {
    const offset = getZurichOffsetString(trimmed);
    return `${trimmed}T00:00:00${offset}`;
  }
  if (ISO_TS_REGEX.test(trimmed)) {
    return trimmed;
  }
  return null;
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

function setBoundedCache(key: string, payload: unknown, ttlMs: number): void {
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey) cache.delete(oldestKey);
  }
  cache.set(key, {
    expiresAt: Date.now() + ttlMs,
    payload,
  });
}

async function fetchPrimeoChunk(
  startIso: string,
  endIso: string,
  region: string
): Promise<{ publicationTimestamp: string | null; slots: NormalizedSlot[] }> {
  const params = new URLSearchParams({
    start_timestamp: startIso,
    end_timestamp: endIso,
    tariff_name: region,
  });

  const url = `${PRIMEO_API_BASE}?${params.toString()}`;
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
      'User-Agent': 'PrimeoPulseDashboard/1.0',
    },
    signal: AbortSignal.timeout(12000),
  });

  if (!response.ok) {
    if (response.status === 404 || response.status === 400) {
      return { publicationTimestamp: null, slots: [] };
    }
    throw new Error(`Primeo upstream returned HTTP ${response.status}`);
  }

  const raw = (await response.json()) as PrimeoRawResponse;
  const prices = Array.isArray(raw.prices) ? raw.prices : [];

  const slots: NormalizedSlot[] = [];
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

async function fetchPrimeoRange(
  startIso: string,
  endIso: string,
  region: string
) {
  const cacheKey = `${region}|${startIso}|${endIso}`;
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return { ...(hit.payload as Record<string, unknown>), cached: true };
  }

  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  const totalDays = (endMs - startMs) / (1000 * 60 * 60 * 24);

  let allSlots: NormalizedSlot[] = [];
  let latestPublication: string | null = null;

  if (totalDays <= 31) {
    const chunk = await fetchPrimeoChunk(startIso, endIso, region);
    allSlots = chunk.slots;
    latestPublication = chunk.publicationTimestamp;
  } else {
    // Chunk into 30-day windows for multi-month historical queries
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
      chunks.map((c) => fetchPrimeoChunk(c.s, c.e, region))
    );

    const seen = new Set<number>();
    for (const r of results) {
      if (r.publicationTimestamp) {
        if (!latestPublication || r.publicationTimestamp > latestPublication) {
          latestPublication = r.publicationTimestamp;
        }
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

  const integratedValues = allSlots.map((s) => s.integrated);
  const sortedValues = [...integratedValues].sort((a, b) => a - b);

  let cheapestSlot: NormalizedSlot | null = null;
  let priciestSlot: NormalizedSlot | null = null;
  let sum = 0;

  for (const s of allSlots) {
    sum += s.integrated;
    if (!cheapestSlot || s.integrated < cheapestSlot.integrated) {
      cheapestSlot = s;
    }
    if (!priciestSlot || s.integrated > priciestSlot.integrated) {
      priciestSlot = s;
    }
  }

  const count = allSlots.length;
  const min = count > 0 ? sortedValues[0] : 0;
  const max = count > 0 ? sortedValues[count - 1] : 0;
  const avg = count > 0 ? round4(sum / count) : 0;
  const median = count > 0 ? round4(percentile(sortedValues, 0.5)) : 0;
  const p25 = count > 0 ? round4(percentile(sortedValues, 0.25)) : 0;
  const p75 = count > 0 ? round4(percentile(sortedValues, 0.75)) : 0;

  const payload = {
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
      avg,
      median,
      spread: round4(max - min),
      p25,
      p75,
      cheapestSlot,
      priciestSlot,
    },
  };

  // Purely historical data (>2 days old) can be cached longer; near-real-time cached 5 min
  const twoDaysAgoMs = Date.now() - 2 * 24 * 60 * 60 * 1000;
  const ttlMs = endMs < twoDaysAgoMs ? 6 * 60 * 60 * 1000 : 5 * 60 * 1000;
  setBoundedCache(cacheKey, payload, ttlMs);

  return payload;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timezone: 'Europe/Zurich' });
  });

  app.get('/api/tariffs', async (req, res) => {
    try {
      const rawRegion = String(req.query.region ?? 'NetzDynamischAVAG');
      if (!ALLOWED_REGIONS.has(rawRegion)) {
        res.status(400).json({
          error: 'Invalid region. Allowed: NetzDynamischAVAG, NetzDynamisch, NetzDynamischELAG.',
        });
        return;
      }

      const todayZurich = zurichDateFmt.format(new Date());
      const tomorrowDate = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const tomorrowZurich = zurichDateFmt.format(tomorrowDate);

      const startRaw = String(req.query.start ?? todayZurich);
      const endRaw = String(req.query.end ?? tomorrowZurich);

      const startIso = normalizeTimestampInput(startRaw);
      const endIso = normalizeTimestampInput(endRaw);

      if (!startIso || !endIso) {
        res.status(400).json({
          error: 'Invalid start or end format. Use YYYY-MM-DD or ISO-8601 timestamp.',
        });
        return;
      }

      const startMs = Date.parse(startIso);
      const endMs = Date.parse(endIso);

      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        res.status(400).json({
          error: 'End timestamp must be strictly after start timestamp.',
        });
        return;
      }

      const spanDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
      if (spanDays > MAX_RANGE_DAYS) {
        res.status(400).json({
          error: `Requested range exceeds maximum allowed window of ${MAX_RANGE_DAYS} days.`,
        });
        return;
      }

      const data = await fetchPrimeoRange(startIso, endIso, rawRegion);
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json(data);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to retrieve Primeo Energie tariff data.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/tariffs/compare', async (req, res) => {
    try {
      const todayZurich = zurichDateFmt.format(new Date());
      const tomorrowZurich = zurichDateFmt.format(new Date(Date.now() + 24 * 60 * 60 * 1000));

      const startIso = normalizeTimestampInput(String(req.query.start ?? todayZurich));
      const endIso = normalizeTimestampInput(String(req.query.end ?? tomorrowZurich));

      if (!startIso || !endIso) {
        res.status(400).json({ error: 'Invalid start or end format.' });
        return;
      }

      const startMs = Date.parse(startIso);
      const endMs = Date.parse(endIso);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        res.status(400).json({ error: 'End timestamp must be strictly after start timestamp.' });
        return;
      }

      const spanDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
      if (spanDays > 14) {
        res.status(400).json({ error: 'Regional comparison supports up to 14 days at once.' });
        return;
      }

      const regions = ['NetzDynamischAVAG', 'NetzDynamisch', 'NetzDynamischELAG'];
      const results = await Promise.all(
        regions.map((region) => fetchPrimeoRange(startIso, endIso, region))
      );

      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json({
        start: startIso,
        end: endIso,
        regions: results,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to compare regional tariffs.';
      res.status(502).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Primeo Pulse server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
