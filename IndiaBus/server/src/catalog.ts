import fs from 'node:fs';
import path from 'node:path';
import {
  USER_AGENT,
  getCacheDir,
  getFetchTimeoutMs,
  isSafePublicHttpUrl,
  readResponseBytesWithLimit,
  safeFetch,
} from './config.js';

export interface BusFeedCatalogEntry {
  id: string;
  state: string;
  name: string;
  modes: string[];
  isMixedMode: boolean;
  agencies: string[];
  zipUrl: string | null;
  mirrorUrl?: string;
  mapUrl?: string;
  hasStaticFeed: boolean;
  source: string;
  sourceUrl?: string;
  license: string;
  note?: string;
  serviceStart?: string;
  serviceEnd?: string;
  routesCount: number | null;
  stopsCount: number | null;
  tripsCount: number | null;
  shapesCount: number | null;
  bytes: number | null;
  hasLiveFeed: boolean;
  liveFeedUrl?: string;
  tripUpdatesUrl?: string;
  serviceAlertsUrl?: string;
  statusUrl?: string;
  vehiclesInfoUrl?: string;
  liveAttribution?: string;
}

/**
 * Verified public endpoints on maps.reclaim.city discovered directly from
 * api.reclaim.city/docs and HTTP verification, used only when feeds.json omits them.
 */
const VERIFIED_SUPPLEMENTS: Record<
  string,
  {
    zipUrl?: string;
    vehiclePositions?: string;
    tripUpdates?: string;
    status?: string;
    note?: string;
  }
> = {
  rjrtc: {
    vehiclePositions: 'https://maps.reclaim.city/rjrtc/rt/vehicle_positions.pb',
    tripUpdates: 'https://maps.reclaim.city/rjrtc/rt/trip_updates.pb',
    status: 'https://maps.reclaim.city/rjrtc/rt/status.json',
    note: 'RSRTC live feed verified via reclaim.city mirror (may show partial active fleet)',
  },
  pune: {
    vehiclePositions: 'https://maps.reclaim.city/pune/rt/vehicle_positions.pb',
    tripUpdates: 'https://maps.reclaim.city/pune/rt/trip_updates.pb',
    status: 'https://maps.reclaim.city/pune/rt/status.json',
    note: 'PMPML mirror endpoint exists; automatically flagged DELAYED whenever upstream timestamps go stale',
  },
  osrtc: {
    zipUrl: 'https://maps.reclaim.city/osrtc/rt/gtfs.zip',
  },
};

export interface AlertFeedEntry {
  id: string;
  name: string;
  state: string;
  serviceAlertsUrl: string;
  statusUrl?: string;
  source: string;
}

export interface CatalogResponse {
  generated?: string;
  fetchedAt: string;
  sourceUrl: string;
  totalCatalogFeeds: number;
  coveredBusFeeds: BusFeedCatalogEntry[];
  feedsWithoutStaticZip: { id: string; name: string; state: string; reason: string }[];
  uncoveredReferenceCities: { name: string; state: string; reason: string }[];
  alertFeeds: AlertFeedEntry[];
  cachedFromDisk?: boolean;
}

const REFERENCE_CITIES: { name: string; state: string; matchIds: string[] }[] = [
  { name: 'Delhi', state: 'NCT of Delhi', matchIds: ['delhi'] },
  { name: 'Bengaluru', state: 'Karnataka', matchIds: ['bengaluru'] },
  { name: 'Mumbai', state: 'Maharashtra', matchIds: ['mumbai'] },
  { name: 'Chennai', state: 'Tamil Nadu', matchIds: ['mtc'] },
  { name: 'Hyderabad', state: 'Telangana', matchIds: ['hyderabad', 'tgsrtc'] },
  { name: 'Kanpur', state: 'Uttar Pradesh', matchIds: ['kanpur'] },
  { name: 'Lucknow', state: 'Uttar Pradesh', matchIds: ['lucknow'] },
  { name: 'Jaipur', state: 'Rajasthan', matchIds: ['jaipur'] },
  { name: 'Kolkata', state: 'West Bengal', matchIds: ['kolkata', 'wbtc'] },
  { name: 'Pune', state: 'Maharashtra', matchIds: ['pune'] },
  { name: 'Ahmedabad', state: 'Gujarat', matchIds: ['ahmedabad'] },
];

let cachedCatalog: { data: CatalogResponse; expiresAt: number } | null = null;
let inFlightCatalog: Promise<CatalogResponse> | null = null;

function normalizeFeedList(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[];
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.feeds)) return obj.feeds as Record<string, unknown>[];
    return Object.entries(obj).map(([k, v]) =>
      v && typeof v === 'object' ? { id: k, ...(v as Record<string, unknown>) } : { id: k }
    );
  }
  return [];
}

function asOptionalString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function asOptionalNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function parseCatalogPayload(
  json: unknown,
  sourceUrl: string,
  rawBase: string
): CatalogResponse {
  const obj = json && typeof json === 'object' ? (json as Record<string, unknown>) : {};
  const entries = normalizeFeedList(json);
  const coveredBusFeeds: BusFeedCatalogEntry[] = [];
  const feedsWithoutStaticZip: { id: string; name: string; state: string; reason: string }[] = [];
  const alertFeeds: AlertFeedEntry[] = [];

  for (const item of entries) {
    const rawModes = Array.isArray(item.modes)
      ? item.modes.map(String)
      : typeof item.mode === 'string'
      ? [item.mode]
      : [];

    const pathStr = String(item.path || item.file || item.zip || '').replace(/^\/+/, '');
    const id = String(item.id || pathStr.replace(/\.zip$/i, '').replace(/\//g, '-') || '').trim();
    if (!id) continue;

    const state = String(item.state || pathStr.split('/')[0] || 'India');
    const name = String(item.name || item.city || id);

    // Source may be an object { name, url, licence } in India_GTFS or a plain string in legacy catalogs
    const srcObj =
      item.source && typeof item.source === 'object'
        ? (item.source as { name?: unknown; url?: unknown; licence?: unknown; license?: unknown })
        : null;
    const sourceName =
      (srcObj && asOptionalString(srcObj.name)) ||
      (typeof item.source === 'string' && item.source.trim() ? item.source.trim() : '') ||
      'reclaimchennai/India_GTFS';
    const sourceUrlField = srcObj ? asOptionalString(srcObj.url) : undefined;
    const license =
      asOptionalString(item.license) ||
      asOptionalString(item.licence) ||
      (srcObj && (asOptionalString(srcObj.licence) || asOptionalString(srcObj.license))) ||
      'Not stated by upstream source — verify terms before redistribution';

    const supplement = VERIFIED_SUPPLEMENTS[id];

    // Realtime may be an object { vehicle_positions, trip_updates, service_alerts, status } or a string
    const rtObj =
      item.realtime && typeof item.realtime === 'object'
        ? (item.realtime as {
            vehicle_positions?: unknown;
            trip_updates?: unknown;
            service_alerts?: unknown;
            alerts?: unknown;
            status?: unknown;
          })
        : null;
    const liveFeedUrl =
      (rtObj && asOptionalString(rtObj.vehicle_positions)) ||
      asOptionalString(item.gtfs_rt) ||
      supplement?.vehiclePositions;
    const tripUpdatesUrl =
      (rtObj ? asOptionalString(rtObj.trip_updates) : undefined) || supplement?.tripUpdates;
    const serviceAlertsUrl = rtObj
      ? asOptionalString(rtObj.service_alerts) || asOptionalString(rtObj.alerts)
      : undefined;
    const statusUrl = (rtObj ? asOptionalString(rtObj.status) : undefined) || supplement?.status;
    let vehiclesInfoUrl: string | undefined;
    if (liveFeedUrl && isSafePublicHttpUrl(liveFeedUrl)) {
      try {
        const parsedLive = new URL(liveFeedUrl);
        if (
          parsedLive.hostname.toLowerCase() === 'maps.reclaim.city' &&
          parsedLive.pathname.endsWith('/vehicle_positions.pb')
        ) {
          parsedLive.pathname = parsedLive.pathname.replace(/\/vehicle_positions\.pb$/, '/vehicles_info.json');
          vehiclesInfoUrl = parsedLive.toString();
        }
      } catch {
        vehiclesInfoUrl = undefined;
      }
    }

    if (serviceAlertsUrl && isSafePublicHttpUrl(serviceAlertsUrl)) {
      alertFeeds.push({
        id,
        name,
        state,
        serviceAlertsUrl,
        statusUrl: statusUrl && isSafePublicHttpUrl(statusUrl) ? statusUrl : undefined,
        source: `${name} notices via reclaim.city`,
      });
    }

    // Strictly include bus feeds for the bus catalog (exclude metro-only, rail-only, ferry-only)
    const isBus = rawModes.some((m) => m.toLowerCase().includes('bus'));
    if (!isBus) continue;

    const isMixedMode = rawModes.length > 1;
    const downloadUrl = asOptionalString(item.download);
    const mirrorUrl = asOptionalString(item.mirror);
    const constructedZipUrl =
      downloadUrl ||
      (pathStr ? (pathStr.startsWith('http') ? pathStr : `${rawBase}${pathStr}`) : null) ||
      supplement?.zipUrl ||
      null;
    const zipUrl =
      constructedZipUrl && isSafePublicHttpUrl(constructedZipUrl) ? constructedZipUrl : null;
    const bytes = asOptionalNumber(item.bytes);
    const hasStaticFeed = Boolean(zipUrl && (bytes === null || bytes > 0));
    const hasLiveFeed = Boolean(liveFeedUrl && isSafePublicHttpUrl(liveFeedUrl));

    if (!hasStaticFeed && !hasLiveFeed) {
      feedsWithoutStaticZip.push({
        id,
        name,
        state,
        reason: asOptionalString(item.note) || 'No public static GTFS ZIP or live feed available yet',
      });
      continue;
    }

    const agencies = Array.isArray(item.agencies) ? item.agencies.map(String) : [];

    coveredBusFeeds.push({
      id,
      state,
      name,
      modes: rawModes,
      isMixedMode,
      agencies,
      zipUrl: hasStaticFeed ? zipUrl : null,
      mirrorUrl: mirrorUrl && isSafePublicHttpUrl(mirrorUrl) ? mirrorUrl : undefined,
      mapUrl: asOptionalString(item.map),
      hasStaticFeed,
      source: sourceName,
      sourceUrl: sourceUrlField && isSafePublicHttpUrl(sourceUrlField) ? sourceUrlField : undefined,
      license,
      note: asOptionalString(item.note) || supplement?.note,
      serviceStart: asOptionalString(item.service_start),
      serviceEnd: asOptionalString(item.service_end),
      routesCount: asOptionalNumber(item.routes),
      stopsCount: asOptionalNumber(item.stops),
      tripsCount: asOptionalNumber(item.trips),
      shapesCount: asOptionalNumber(item.shapes),
      bytes,
      hasLiveFeed,
      liveFeedUrl: hasLiveFeed ? liveFeedUrl : undefined,
      tripUpdatesUrl:
        tripUpdatesUrl && isSafePublicHttpUrl(tripUpdatesUrl) ? tripUpdatesUrl : undefined,
      serviceAlertsUrl:
        serviceAlertsUrl && isSafePublicHttpUrl(serviceAlertsUrl) ? serviceAlertsUrl : undefined,
      statusUrl: statusUrl && isSafePublicHttpUrl(statusUrl) ? statusUrl : undefined,
      vehiclesInfoUrl:
        vehiclesInfoUrl && isSafePublicHttpUrl(vehiclesInfoUrl) ? vehiclesInfoUrl : undefined,
      liveAttribution: hasLiveFeed
        ? `Live bus data: ${agencies[0] || name}, via reclaim.city`
        : undefined,
    });
  }

  // Sort live-capable feeds first, then alphabetically by state and name
  coveredBusFeeds.sort((a, b) => {
    if (a.hasLiveFeed !== b.hasLiveFeed) return a.hasLiveFeed ? -1 : 1;
    return a.state.localeCompare(b.state) || a.name.localeCompare(b.name);
  });

  const coveredIds = new Set(coveredBusFeeds.map((f) => f.id.toLowerCase()));
  const uncoveredReferenceCities = REFERENCE_CITIES.filter(
    (rc) => !rc.matchIds.some((mid) => coveredIds.has(mid))
  ).map((rc) => ({
    name: rc.name,
    state: rc.state,
    reason: 'No public GTFS bus feed found in verified catalog',
  }));

  return {
    generated: asOptionalString(obj.generated),
    fetchedAt: new Date().toISOString(),
    sourceUrl,
    totalCatalogFeeds: entries.length,
    coveredBusFeeds,
    feedsWithoutStaticZip,
    uncoveredReferenceCities,
    alertFeeds,
  };
}

function getCatalogCacheFile(): string {
  return path.join(getCacheDir(), 'feeds-cache.json');
}

function readDiskCatalog(): CatalogResponse | null {
  try {
    const file = getCatalogCacheFile();
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as CatalogResponse;
    if (Array.isArray(raw.coveredBusFeeds) && raw.coveredBusFeeds.length > 0) {
      return { ...raw, cachedFromDisk: true };
    }
    return null;
  } catch {
    return null;
  }
}

function writeDiskCatalog(data: CatalogResponse): void {
  try {
    fs.mkdirSync(getCacheDir(), { recursive: true });
    fs.writeFileSync(getCatalogCacheFile(), JSON.stringify(data), 'utf8');
  } catch {
    // Non-fatal cache write failure
  }
}

export async function getBusFeedCatalog(forceRefresh = false): Promise<CatalogResponse> {
  if (!forceRefresh && cachedCatalog && Date.now() < cachedCatalog.expiresAt) {
    return cachedCatalog.data;
  }

  if (inFlightCatalog && !forceRefresh) {
    return inFlightCatalog;
  }

  const catalogUrl =
    process.env.INDIA_GTFS_CATALOG_URL?.trim() ||
    'https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/feeds.json';
  const rawBase = (
    process.env.INDIA_GTFS_RAW_BASE?.trim() ||
    'https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/'
  ).replace(/\/?$/, '/');

  const task = (async (): Promise<CatalogResponse> => {
    try {
      if (!isSafePublicHttpUrl(catalogUrl)) {
        throw new Error('Configured INDIA_GTFS_CATALOG_URL is not a safe public HTTP(S) URL');
      }
      const res = await safeFetch(catalogUrl, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(getFetchTimeoutMs()),
      });
      if (!res.ok) {
        throw new Error(`Failed to fetch India_GTFS catalog (HTTP ${res.status})`);
      }
      const bytes = await readResponseBytesWithLimit(res, 10 * 1024 * 1024);
      const json: unknown = JSON.parse(new TextDecoder('utf-8').decode(bytes));
      const data = parseCatalogPayload(json, catalogUrl, rawBase);
      cachedCatalog = { data, expiresAt: Date.now() + 10 * 60 * 1000 };
      writeDiskCatalog(data);
      return data;
    } catch (err) {
      if (cachedCatalog) {
        return cachedCatalog.data;
      }
      const disk = readDiskCatalog();
      if (disk) {
        cachedCatalog = { data: disk, expiresAt: Date.now() + 60 * 1000 };
        return disk;
      }
      throw err;
    } finally {
      inFlightCatalog = null;
    }
  })();

  inFlightCatalog = task;
  return task;
}

export function clearCatalogCacheForTest(): void {
  cachedCatalog = null;
  inFlightCatalog = null;
}
