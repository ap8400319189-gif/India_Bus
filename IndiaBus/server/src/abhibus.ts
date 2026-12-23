import { Router, type NextFunction, type Request, type Response } from 'express';
import { safeFetch, USER_AGENT } from './config.js';

export const ABHIBUS_MCP_URL = 'https://www.abhibus.com/mcp';
export const ABHIBUS_SITE_URL = 'https://www.abhibus.com';
export const ABHIBUS_PROTOCOL_VERSION = '2025-06-18';
export const ABHIBUS_CACHE_TTL_MS = 5 * 60 * 1000;
export const ABHIBUS_TIMEOUT_MS = 15_000;
const MAX_CACHE_ENTRIES = 200;

export interface AbhiBusService {
  optionNumber: number;
  operator: string;
  busType: string;
  departure: string;
  arrival: string;
  duration: string | null;
  fare: number | null;
  currency: 'INR';
  rating: string | null;
  bookingUrl: string;
  busRef: string | null;
}

export interface AbhiBusSearchResult {
  source: string;
  destination: string;
  date: string;
  page: number;
  totalAvailable: number | null;
  minFare: number | null;
  searchUrl: string;
  buses: AbhiBusService[];
  attribution: 'Data sourced from abhibus.com';
  sourceUrl: string;
  cached: boolean;
  fetchedAt: string;
}

export interface AbhiBusRouterOptions {
  fetcher?: typeof safeFetch;
  now?: () => number;
  timeoutMs?: number;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

function getTodayIstDate(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowMs));
}

function isValidCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function toDDMMYYYY(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `${d}-${m}-${y}`;
}

function cleanCityInput(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ');
}

function buildSearchUrlFromRef(busRef: string | null, fallbackDate: string): string | null {
  if (!busRef) return null;
  const parts = busRef.split('/');
  if (parts.length < 5) return null;
  const [fromId, fromName, toId, toName, refDate] = parts;
  if (!/^\d+$/.test(fromId) || !/^\d+$/.test(toId) || !fromName || !toName) return null;
  const useDate = isValidCalendarDate(refDate) ? refDate : fallbackDate;
  return `${ABHIBUS_SITE_URL}/bus_search/${encodeURIComponent(fromName)}/${fromId}/${encodeURIComponent(toName)}/${toId}/${toDDMMYYYY(useDate)}/O`;
}

function stripMarkdown(s: string): string {
  return s.replace(/\*\*/g, '').replace(/`/g, '').trim();
}

function parseFare(raw: string): number | null {
  const cleaned = raw.replace(/[^\d.]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

export function extractJsonRpcPayload(rawBody: string, contentType: string): unknown {
  if (contentType.includes('text/event-stream') || rawBody.trimStart().startsWith('event:') || rawBody.trimStart().startsWith('data:')) {
    const dataLines = rawBody
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(dataLines[i]);
      } catch {
        continue;
      }
    }
    throw new Error('AbhiBus returned an unreadable event stream.');
  }
  return JSON.parse(rawBody);
}

/**
 * Parses AbhiBus search_buses markdown response into typed service records.
 * Leaves any missing optional field as null instead of inventing values.
 */
export function parseAbhiBusMarkdown(
  markdown: string,
  meta: { source: string; destination: string; date: string; page: number }
): Omit<AbhiBusSearchResult, 'cached' | 'fetchedAt'> {
  const lines = markdown.split(/\r?\n/);

  let totalAvailable: number | null = null;
  let minFare: number | null = null;
  const busRefByOption = new Map<number, string>();
  const durationByOption = new Map<number, string>();

  for (const line of lines) {
    const trimmed = line.trim();
    const summaryMatch = /(\d[\d,]*)\s+buses\b/i.exec(trimmed);
    if (summaryMatch && totalAvailable === null) {
      totalAvailable = Number(summaryMatch[1].replace(/,/g, ''));
      const minFareMatch = /from\s+\*{0,2}₹\s*([\d,]+(?:\.\d+)?)/i.exec(trimmed);
      if (minFareMatch) minFare = parseFare(minFareMatch[1]);
    }

    const refMatch = /^-\s*option\s+(\d+)\s+busRef:\s*(\S+)/i.exec(trimmed);
    if (refMatch) {
      busRefByOption.set(Number(refMatch[1]), refMatch[2].trim());
    }

    const factMatch = /^(\d+)\.\s+.+?\|\s*.+?\s*\(([^)]*\d+[hm][^)]*)\)/i.exec(trimmed);
    if (factMatch) {
      durationByOption.set(Number(factMatch[1]), factMatch[2].trim());
    }
  }

  let routeSearchUrl: string | null = null;
  for (const ref of busRefByOption.values()) {
    routeSearchUrl = buildSearchUrlFromRef(ref, meta.date);
    if (routeSearchUrl) break;
  }
  const searchUrl = routeSearchUrl || ABHIBUS_SITE_URL;

  const buses: AbhiBusService[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('|')) continue;
    const cells = trimmed
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    if (cells.length < 4) continue;
    if (!/^\d+$/.test(cells[0])) continue;

    const optionNumber = Number(cells[0]);
    const timeText = stripMarkdown(cells[1]).replace(/^[^\d]+/, '').trim();
    const [depRaw, arrRaw] = timeText.split(/\s*(?:→|->|–|—)\s*/);
    const departure = (depRaw || '').trim();
    const arrival = (arrRaw || '').trim();
    if (!departure || !arrival) continue;

    const busParts = cells[2].split(/\s*·\s*/).map((p) => stripMarkdown(p)).filter(Boolean);
    const operator = busParts[0] || '';
    if (!operator) continue;
    let rating: string | null = null;
    const typeParts: string[] = [];
    for (let i = 1; i < busParts.length; i++) {
      const part = busParts[i];
      const ratingMatch = /★\s*([\d.]+)/.exec(part);
      if (ratingMatch) {
        rating = ratingMatch[1];
      } else {
        typeParts.push(part);
      }
    }
    const busType = typeParts.join(' · ') || 'Bus';

    const fare = parseFare(stripMarkdown(cells[3]));
    const busRef = busRefByOption.get(optionNumber) || null;
    const bookingUrl = buildSearchUrlFromRef(busRef, meta.date) || searchUrl;
    const duration = durationByOption.get(optionNumber) || null;

    buses.push({
      optionNumber,
      operator,
      busType,
      departure,
      arrival,
      duration,
      fare,
      currency: 'INR',
      rating,
      bookingUrl,
      busRef,
    });
  }

  return {
    source: meta.source,
    destination: meta.destination,
    date: meta.date,
    page: meta.page,
    totalAvailable,
    minFare,
    searchUrl,
    buses,
    attribution: 'Data sourced from abhibus.com',
    sourceUrl: ABHIBUS_SITE_URL,
  };
}

function createSearchRateLimiter(windowMs: number, maxRequests: number, nowFn: () => number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = nowFn();
    const existing = buckets.get(ip);
    if (!existing || now > existing.resetAt) {
      if (buckets.size >= 2000) {
        for (const [k, v] of buckets) {
          if (now > v.resetAt) buckets.delete(k);
        }
      }
      buckets.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    existing.count += 1;
    if (existing.count > maxRequests) {
      res.status(429).json({
        error: 'Too many bus searches. Please wait a minute and try again.',
        sourceUrl: ABHIBUS_SITE_URL,
      });
      return;
    }
    next();
  };
}

export function createAbhiBusRouter(options: AbhiBusRouterOptions = {}): Router {
  const router = Router();
  const fetcher = options.fetcher || safeFetch;
  const nowFn = options.now || (() => Date.now());
  const timeoutMs = options.timeoutMs || ABHIBUS_TIMEOUT_MS;
  const cache = new Map<string, { expiresAt: number; payload: AbhiBusSearchResult }>();

  router.use(
    '/search',
    createSearchRateLimiter(options.rateLimitWindowMs ?? 60_000, options.rateLimitMax ?? 20, nowFn)
  );

  // GET /api/buses/search?from=&to=&date=YYYY-MM-DD&page=1
  router.get('/search', async (req: Request, res: Response) => {
    const from = cleanCityInput(req.query.from);
    const to = cleanCityInput(req.query.to);
    const rawDate = cleanCityInput(req.query.date);
    const rawPage = req.query.page === undefined ? '1' : String(req.query.page).trim();

    if (from.length < 2 || from.length > 80) {
      res.status(400).json({ error: 'Enter a valid "from" city (2–80 characters).' });
      return;
    }
    if (to.length < 2 || to.length > 80) {
      res.status(400).json({ error: 'Enter a valid "to" city (2–80 characters).' });
      return;
    }
    if (from.toLowerCase() === to.toLowerCase()) {
      res.status(400).json({ error: 'Departure and destination cities must be different.' });
      return;
    }

    const todayIst = getTodayIstDate(nowFn());
    const date = rawDate || todayIst;
    if (!isValidCalendarDate(date)) {
      res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
      return;
    }
    if (date < todayIst) {
      res.status(400).json({ error: `Date cannot be before today (${todayIst}).` });
      return;
    }

    const page = Number(rawPage);
    if (!Number.isInteger(page) || page < 1 || page > 20) {
      res.status(400).json({ error: 'Invalid page parameter (must be integer 1–20).' });
      return;
    }

    const cacheKey = `${from.toLowerCase()}|${to.toLowerCase()}|${date}|${page}`;
    const now = nowFn();
    const cached = cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      res.json({ ...cached.payload, cached: true });
      return;
    }

    try {
      const upstreamRes = await fetcher(ABHIBUS_MCP_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'MCP-Protocol-Version': ABHIBUS_PROTOCOL_VERSION,
          'User-Agent': USER_AGENT,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'search_buses',
            arguments: { source: from, destination: to, jdate: date, page },
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!upstreamRes.ok) {
        res.status(502).json({
          error: `AbhiBus search is temporarily unavailable (HTTP ${upstreamRes.status}).`,
          sourceUrl: ABHIBUS_SITE_URL,
        });
        return;
      }

      const contentType = upstreamRes.headers.get('content-type') || '';
      const rawText = await upstreamRes.text();
      const rpc = extractJsonRpcPayload(rawText, contentType) as {
        error?: { message?: string };
        result?: { isError?: boolean; content?: Array<{ type?: string; text?: string }> };
      };

      if (rpc?.error) {
        res.status(502).json({
          error: rpc.error.message || 'AbhiBus rejected the search request.',
          sourceUrl: ABHIBUS_SITE_URL,
        });
        return;
      }

      const textBlock = rpc?.result?.content?.find((c) => c.type === 'text' && typeof c.text === 'string')?.text || '';
      if (rpc?.result?.isError) {
        res.status(502).json({
          error: textBlock || 'AbhiBus could not complete this search. Try again in a moment.',
          sourceUrl: ABHIBUS_SITE_URL,
        });
        return;
      }

      const parsed = parseAbhiBusMarkdown(textBlock, { source: from, destination: to, date, page });
      const payload: AbhiBusSearchResult = {
        ...parsed,
        cached: false,
        fetchedAt: new Date(now).toISOString(),
      };

      if (cache.size >= MAX_CACHE_ENTRIES) {
        for (const [k, v] of cache) {
          if (v.expiresAt <= now) cache.delete(k);
        }
        if (cache.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = cache.keys().next().value;
          if (oldestKey !== undefined) cache.delete(oldestKey);
        }
      }
      cache.set(cacheKey, { expiresAt: now + ABHIBUS_CACHE_TTL_MS, payload });
      res.json(payload);
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      res.status(isTimeout ? 504 : 502).json({
        error: isTimeout
          ? 'AbhiBus search timed out. Please try again or search directly on abhibus.com.'
          : 'Unable to reach AbhiBus right now. Please try again or visit abhibus.com.',
        sourceUrl: ABHIBUS_SITE_URL,
      });
    }
  });

  return router;
}
