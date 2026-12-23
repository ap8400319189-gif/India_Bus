import { isValidCoord, safeFetch, USER_AGENT } from '../config.js';
import type { SimDataset, SimResolvedPlace } from './types.js';

export type NominatimFetcher = (query: string) => Promise<Array<{ lat: string; lon: string; display_name?: string }>>;

const MIN_INTERVAL_MS = 1000;
const MAX_CACHE_ENTRIES = 500;

let lastNominatimCallAt = 0;
let throttleChain: Promise<void> = Promise.resolve();
const geocodeCache = new Map<string, SimResolvedPlace>();

export function clearGeocodeCache(): void {
  geocodeCache.clear();
}

async function waitForRateLimitSlot(): Promise<void> {
  const prev = throttleChain;
  let release!: () => void;
  throttleChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  const elapsed = Date.now() - lastNominatimCallAt;
  if (elapsed < MIN_INTERVAL_MS) {
    await new Promise((resolve) => setTimeout(resolve, MIN_INTERVAL_MS - elapsed));
  }
  lastNominatimCallAt = Date.now();
  release();
}

async function defaultNominatimFetch(
  query: string
): Promise<Array<{ lat: string; lon: string; display_name?: string }>> {
  await waitForRateLimitSlot();
  const normalizedQuery = /india|uttar pradesh|\bup\b/i.test(query) ? query : `${query}, Uttar Pradesh, India`;
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in&q=${encodeURIComponent(normalizedQuery)}`;

  let res: Response;
  try {
    res = await safeFetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });
  } catch (err) {
    throw new Error(
      `Place lookup unavailable (Nominatim request failed): ${err instanceof Error ? err.message : 'network error'}`
    );
  }

  if (!res.ok) {
    throw new Error(`Place lookup failed (Nominatim returned HTTP ${res.status}). Try choosing a listed stop city.`);
  }

  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) {
    throw new Error('Place lookup returned an unexpected response format.');
  }
  return data as Array<{ lat: string; lon: string; display_name?: string }>;
}

/**
 * Resolves a user-supplied place query or coordinates:
 * 1. Exact case-insensitive match against known dataset stop names.
 * 2. Explicit lat/lon coordinates if supplied.
 * 3. Cached / throttled (1 req/s) Nominatim lookup restricted to India — submit only.
 */
export async function resolvePlace(
  dataset: SimDataset,
  input: { name?: string; lat?: number; lon?: number },
  nominatimFetch: NominatimFetcher = defaultNominatimFetch
): Promise<SimResolvedPlace> {
  const rawName = input.name?.trim() || '';

  // 1. Known stop match first (no network call)
  if (rawName) {
    const known = dataset.stopMap.get(rawName.toLowerCase());
    if (known) {
      return {
        query: rawName,
        label: known.name,
        lat: known.lat,
        lon: known.lon,
        source: 'known_stop',
      };
    }
  }

  // 2. Explicit coordinates (e.g. browser geolocation, never stored)
  if (typeof input.lat === 'number' && typeof input.lon === 'number') {
    if (!isValidCoord(input.lat, input.lon)) {
      throw new Error('Invalid coordinates provided.');
    }
    return {
      query: rawName || `${input.lat.toFixed(4)}, ${input.lon.toFixed(4)}`,
      label: rawName || `My location (${input.lat.toFixed(3)}, ${input.lon.toFixed(3)})`,
      lat: input.lat,
      lon: input.lon,
      source: 'coordinates',
    };
  }

  if (!rawName) {
    throw new Error('Please enter a place name or provide coordinates.');
  }

  // 3. Cached Nominatim lookup
  const cacheKey = rawName.toLowerCase();
  const cached = geocodeCache.get(cacheKey);
  if (cached) {
    return { ...cached, query: rawName };
  }

  const hits = await nominatimFetch(rawName);
  if (!hits.length) {
    throw new Error(`Could not find "${rawName}" in India. Try a nearby major city or stop name.`);
  }
  const lat = Number(hits[0].lat);
  const lon = Number(hits[0].lon);
  if (!isValidCoord(lat, lon)) {
    throw new Error(`Lookup returned invalid coordinates for "${rawName}".`);
  }
  const resolved: SimResolvedPlace = {
    query: rawName,
    label: hits[0].display_name ? hits[0].display_name.split(',').slice(0, 2).join(', ').trim() : rawName,
    lat,
    lon,
    source: 'nominatim',
  };

  if (geocodeCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = geocodeCache.keys().next().value;
    if (oldest !== undefined) geocodeCache.delete(oldest);
  }
  geocodeCache.set(cacheKey, resolved);
  return resolved;
}
