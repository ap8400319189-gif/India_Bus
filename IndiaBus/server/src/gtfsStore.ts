import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createReadStream } from 'node:fs';
import AdmZip from 'adm-zip';
import { parse as parseCsvStream } from 'csv-parse';
import { parse as parseCsvSync } from 'csv-parse/sync';
import type { BusFeedCatalogEntry } from './catalog.js';
import {
  USER_AGENT,
  getCacheDir,
  getFetchTimeoutMs,
  getMaxZipBytes,
  isSafePublicHttpUrl,
  isValidCoord,
  readResponseBytesWithLimit,
  safeFetch,
} from './config.js';

export interface StoredStop {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
  location_type?: string;
}

export interface StoredStopTime {
  stop_id: string;
  stop_name: string;
  stop_sequence: number;
  arrival_sec: number | null;
  departure_sec: number | null;
  arrival_time: string | null;
  departure_time: string | null;
}

export interface StoredTripDetail {
  trip_id: string;
  service_id: string;
  headsign?: string;
  direction_id?: 0 | 1;
  shape_id?: string;
  duration_min: number | null;
  stops: StoredStopTime[];
}

export interface StoredRoute {
  route_id: string;
  route_short_name: string;
  route_long_name: string;
  route_type: number;
  route_color: string;
  operator: string;
  origin: string | null;
  destination: string | null;
  distance_km: number | null;
  duration_min: number | null;
  trips_count: number;
  stops_count: number;
  shapeCoords: [number, number][];
}

export interface CityGtfsCache {
  feedId: string;
  name: string;
  state: string;
  source: string;
  sourceUrl?: string;
  license: string;
  syncedAt: string;
  serviceStart?: string;
  serviceEnd?: string;
  stops: StoredStop[];
  stopsById: Map<string, StoredStop>;
  routes: StoredRoute[];
  routesById: Map<string, StoredRoute>;
  tripsByRoute: Map<string, StoredTripDetail[]>;
  routeStopIds: Map<string, Set<string>>;
  stopRouteIds: Map<string, Set<string>>;
  totalTripsInFeed: number;
}

const memoryStore = new Map<string, CityGtfsCache>();
const inFlightSyncs = new Map<string, Promise<CityGtfsCache>>();

const MAX_SHAPE_POINTS_PER_ROUTE = 250;
const MAX_SAMPLE_TRIPS_PER_ROUTE_DIR = 2;
const MAX_TRACKED_TRIPS_TOTAL = 25000;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function polylineDistanceKm(coords: [number, number][]): number | null {
  if (coords.length < 2) return null;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    total += haversineKm(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
  }
  return Math.round(total * 100) / 100;
}

function simplifyCoords(coords: [number, number][], maxPts = MAX_SHAPE_POINTS_PER_ROUTE): [number, number][] {
  if (coords.length <= maxPts) return coords;
  const out: [number, number][] = [];
  const step = (coords.length - 1) / (maxPts - 1);
  for (let i = 0; i < maxPts - 1; i++) {
    out.push(coords[Math.round(i * step)]);
  }
  out.push(coords[coords.length - 1]);
  return out;
}

function sanitizeHexColor(raw: string | undefined, fallback = '#2563EB'): string {
  if (!raw) return fallback;
  const clean = raw.trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(clean)) return `#${clean.toUpperCase()}`;
  if (/^[0-9a-f]{3}$/i.test(clean)) return `#${clean.toUpperCase()}`;
  return fallback;
}

function isBusRouteType(routeTypeRaw: string | undefined): boolean {
  if (!routeTypeRaw || !routeTypeRaw.trim()) return true;
  const rt = Number(routeTypeRaw);
  if (!Number.isInteger(rt)) return false;
  return rt === 3 || (rt >= 700 && rt <= 799);
}

export function parseGtfsTimeToSec(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(raw.trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

function formatSec(sec: number | null): string | null {
  if (sec === null || !Number.isFinite(sec)) return null;
  const totalMin = Math.floor(sec / 60);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}${totalMin >= 1440 ? ' (+1d)' : ''}`;
}

function findZipEntryExact(zip: AdmZip, filename: string): AdmZip.IZipEntry | undefined {
  const target = filename.toLowerCase();
  const entries = zip.getEntries().filter((e) => {
    if (e.isDirectory) return false;
    const norm = e.entryName.replace(/\\/g, '/');
    if (norm.startsWith('__MACOSX/')) return false;
    const base = path.posix.basename(norm).toLowerCase();
    return base === target;
  });
  // Prefer root-level file when multiple matches exist
  return entries.sort((a, b) => a.entryName.length - b.entryName.length)[0];
}

const MAX_UNCOMPRESSED_CSV_BYTES = 250 * 1024 * 1024;

function assertSafeEntrySize(entry: AdmZip.IZipEntry, filename: string): void {
  const declared = entry.header?.size;
  if (typeof declared === 'number' && declared > MAX_UNCOMPRESSED_CSV_BYTES) {
    throw new Error(`GTFS entry "${filename}" exceeds maximum uncompressed size limit`);
  }
}

function readZipCsvSync(zip: AdmZip, filename: string): Record<string, string>[] {
  const entry = findZipEntryExact(zip, filename);
  if (!entry) return [];
  assertSafeEntrySize(entry, filename);
  const data = entry.getData();
  if (data.byteLength > MAX_UNCOMPRESSED_CSV_BYTES) {
    throw new Error(`GTFS entry "${filename}" exceeds maximum uncompressed size limit`);
  }
  const text = data.toString('utf8');
  return parseCsvSync(text, {
    columns: true,
    skip_empty_lines: true,
    bom: true,
    trim: true,
    relax_column_count: true,
  }) as Record<string, string>[];
}

async function streamZipCsv(
  zip: AdmZip,
  filename: string,
  onRow: (row: Record<string, string>) => void
): Promise<void> {
  const entry = findZipEntryExact(zip, filename);
  if (!entry) return;
  assertSafeEntrySize(entry, filename);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'indiabus-csv-'));
  const safeBase = path.basename(filename).replace(/[^a-z0-9._-]/gi, '_');
  const tmpFile = path.join(tmpDir, safeBase);
  try {
    zip.extractEntryTo(entry, tmpDir, false, true, false, safeBase);
    const stat = fs.statSync(tmpFile);
    if (stat.size > MAX_UNCOMPRESSED_CSV_BYTES) {
      throw new Error(`Extracted GTFS entry "${filename}" exceeds maximum uncompressed size limit`);
    }
    const parser = createReadStream(tmpFile, { encoding: 'utf8' }).pipe(
      parseCsvStream({
        columns: true,
        skip_empty_lines: true,
        bom: true,
        trim: true,
        relax_column_count: true,
      })
    );
    for await (const row of parser) {
      onRow(row as Record<string, string>);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function parseGtfsZipBuffer(
  buffer: Buffer,
  meta: {
    id: string;
    name: string;
    state: string;
    source: string;
    sourceUrl?: string;
    license: string;
    serviceStart?: string;
    serviceEnd?: string;
  }
): Promise<CityGtfsCache> {
  const zip = new AdmZip(buffer);

  const rawAgencies = readZipCsvSync(zip, 'agency.txt');
  const agencyMap = new Map(
    rawAgencies.map((a) => [a.agency_id || 'default', a.agency_name || meta.name])
  );

  // Stops
  const stops: StoredStop[] = [];
  const stopsById = new Map<string, StoredStop>();
  for (const s of readZipCsvSync(zip, 'stops.txt')) {
    const lat = Number(s.stop_lat);
    const lon = Number(s.stop_lon);
    if (!s.stop_id || !isValidCoord(lat, lon) || stopsById.has(s.stop_id)) continue;
    const stop: StoredStop = {
      stop_id: s.stop_id,
      stop_name: s.stop_name || s.stop_id,
      stop_lat: lat,
      stop_lon: lon,
      location_type: s.location_type || undefined,
    };
    stops.push(stop);
    stopsById.set(stop.stop_id, stop);
  }

  // Routes (bus only — GTFS 3 and extended 700-799)
  const rawRoutes = readZipCsvSync(zip, 'routes.txt');
  const validRouteRows = new Map<string, Record<string, string>>();
  for (const r of rawRoutes) {
    if (!r.route_id || validRouteRows.has(r.route_id)) continue;
    if (!isBusRouteType(r.route_type)) continue;
    validRouteRows.set(r.route_id, r);
  }

  // Trips: pick representative trips per route+direction to bound memory on huge feeds
  const routeTripCount = new Map<string, number>();
  const routeShapeId = new Map<string, string>();
  const trackedTripMeta = new Map<
    string,
    { route_id: string; service_id: string; headsign?: string; direction_id?: 0 | 1; shape_id?: string }
  >();
  const routeDirPicked = new Map<string, number>();
  let totalTripsInFeed = 0;

  await streamZipCsv(zip, 'trips.txt', (t) => {
    if (!t.trip_id || !t.route_id || !validRouteRows.has(t.route_id)) return;
    totalTripsInFeed++;
    routeTripCount.set(t.route_id, (routeTripCount.get(t.route_id) || 0) + 1);
    if (t.shape_id && !routeShapeId.has(t.route_id)) {
      routeShapeId.set(t.route_id, t.shape_id);
    }

    const dir = t.direction_id === '0' ? 0 : t.direction_id === '1' ? 1 : undefined;
    const key = `${t.route_id}:${dir ?? 'x'}`;
    const already = routeDirPicked.get(key) || 0;
    if (already < MAX_SAMPLE_TRIPS_PER_ROUTE_DIR && trackedTripMeta.size < MAX_TRACKED_TRIPS_TOTAL) {
      routeDirPicked.set(key, already + 1);
      trackedTripMeta.set(t.trip_id, {
        route_id: t.route_id,
        service_id: t.service_id || '',
        headsign: t.trip_headsign || undefined,
        direction_id: dir,
        shape_id: t.shape_id || undefined,
      });
    }
  });

  // Shapes: only collect shape_ids referenced by at least one bus route (saves massive RAM)
  const neededShapeIds = new Set<string>(routeShapeId.values());
  const shapePoints = new Map<string, { lat: number; lon: number; seq: number }[]>();
  if (neededShapeIds.size > 0 && findZipEntryExact(zip, 'shapes.txt')) {
    await streamZipCsv(zip, 'shapes.txt', (sh) => {
      if (!sh.shape_id || !neededShapeIds.has(sh.shape_id)) return;
      const lat = Number(sh.shape_pt_lat);
      const lon = Number(sh.shape_pt_lon);
      const seq = Number(sh.shape_pt_sequence);
      if (!isValidCoord(lat, lon) || !Number.isFinite(seq)) return;
      let list = shapePoints.get(sh.shape_id);
      if (!list) {
        list = [];
        shapePoints.set(sh.shape_id, list);
      }
      list.push({ lat, lon, seq });
    });
  }

  const shapesMap = new Map<string, [number, number][]>();
  shapePoints.forEach((pts, sid) => {
    pts.sort((a, b) => a.seq - b.seq);
    shapesMap.set(
      sid,
      pts.map((p) => [p.lat, p.lon])
    );
  });
  shapePoints.clear();

  // Stream stop_times.txt ONLY for tracked representative trips
  const rawStopTimesByTrip = new Map<
    string,
    { stop_id: string; seq: number; arrSec: number | null; depSec: number | null }[]
  >();
  if (trackedTripMeta.size > 0 && findZipEntryExact(zip, 'stop_times.txt')) {
    await streamZipCsv(zip, 'stop_times.txt', (st) => {
      if (!st.trip_id || !trackedTripMeta.has(st.trip_id)) return;
      if (!st.stop_id || !stopsById.has(st.stop_id)) return;
      const seq = Number(st.stop_sequence);
      if (!Number.isInteger(seq) || seq < 0) return;
      const arrSec = parseGtfsTimeToSec(st.arrival_time) ?? parseGtfsTimeToSec(st.departure_time);
      const depSec = parseGtfsTimeToSec(st.departure_time) ?? arrSec;
      let list = rawStopTimesByTrip.get(st.trip_id);
      if (!list) {
        list = [];
        rawStopTimesByTrip.set(st.trip_id, list);
      }
      list.push({ stop_id: st.stop_id, seq, arrSec, depSec });
    });
  }

  const tripsByRoute = new Map<string, StoredTripDetail[]>();
  const routeStopIds = new Map<string, Set<string>>();
  const stopRouteIds = new Map<string, Set<string>>();

  trackedTripMeta.forEach((tmeta, tripId) => {
    const rawList = rawStopTimesByTrip.get(tripId);
    if (!rawList || rawList.length === 0) return;
    rawList.sort((a, b) => a.seq - b.seq);

    const stopTimes: StoredStopTime[] = rawList.map((x) => {
      const stop = stopsById.get(x.stop_id)!;
      let rStops = routeStopIds.get(tmeta.route_id);
      if (!rStops) {
        rStops = new Set();
        routeStopIds.set(tmeta.route_id, rStops);
      }
      rStops.add(x.stop_id);

      let sRoutes = stopRouteIds.get(x.stop_id);
      if (!sRoutes) {
        sRoutes = new Set();
        stopRouteIds.set(x.stop_id, sRoutes);
      }
      sRoutes.add(tmeta.route_id);

      return {
        stop_id: x.stop_id,
        stop_name: stop.stop_name,
        stop_sequence: x.seq,
        arrival_sec: x.arrSec,
        departure_sec: x.depSec,
        arrival_time: formatSec(x.arrSec),
        departure_time: formatSec(x.depSec),
      };
    });

    const firstDep = stopTimes.find((x) => x.departure_sec !== null)?.departure_sec ?? null;
    const lastArr = [...stopTimes].reverse().find((x) => x.arrival_sec !== null)?.arrival_sec ?? null;
    const durationMin =
      firstDep !== null && lastArr !== null && lastArr >= firstDep
        ? Math.max(1, Math.round((lastArr - firstDep) / 60))
        : null;

    const detail: StoredTripDetail = {
      trip_id: tripId,
      service_id: tmeta.service_id,
      headsign: tmeta.headsign,
      direction_id: tmeta.direction_id,
      shape_id: tmeta.shape_id,
      duration_min: durationMin,
      stops: stopTimes,
    };

    let list = tripsByRoute.get(tmeta.route_id);
    if (!list) {
      list = [];
      tripsByRoute.set(tmeta.route_id, list);
    }
    list.push(detail);
  });

  // Build final routes with origin, destination, distance, duration, simplified shape
  const routes: StoredRoute[] = [];
  const routesById = new Map<string, StoredRoute>();

  validRouteRows.forEach((r, routeId) => {
    const sid = routeShapeId.get(routeId);
    const fullShape = (sid && shapesMap.get(sid)) || [];
    const sampleTrips = tripsByRoute.get(routeId) || [];
    const primaryTrip = sampleTrips.find((t) => t.direction_id === 0) || sampleTrips[0];
    const origin = primaryTrip?.stops[0]?.stop_name ?? null;
    const destination = primaryTrip?.stops[primaryTrip.stops.length - 1]?.stop_name ?? null;

    const fallbackLine: [number, number][] =
      fullShape.length >= 2
        ? fullShape
        : primaryTrip
        ? primaryTrip.stops
            .map((st) => stopsById.get(st.stop_id))
            .filter((s): s is StoredStop => Boolean(s))
            .map((s) => [s.stop_lat, s.stop_lon] as [number, number])
        : [];

    const routeObj: StoredRoute = {
      route_id: routeId,
      route_short_name: r.route_short_name || r.route_long_name || routeId,
      route_long_name:
        r.route_long_name ||
        (origin && destination ? `${origin} – ${destination}` : r.route_short_name || routeId),
      route_type: Number(r.route_type || 3),
      route_color: sanitizeHexColor(r.route_color),
      operator: agencyMap.get(r.agency_id || 'default') || meta.name,
      origin,
      destination,
      distance_km: polylineDistanceKm(fallbackLine),
      duration_min: primaryTrip?.duration_min ?? null,
      trips_count: routeTripCount.get(routeId) || 0,
      stops_count: primaryTrip?.stops.length ?? (routeStopIds.get(routeId)?.size || 0),
      shapeCoords: simplifyCoords(fallbackLine),
    };
    routes.push(routeObj);
    routesById.set(routeId, routeObj);
  });

  return {
    feedId: meta.id,
    name: meta.name,
    state: meta.state,
    source: meta.source,
    sourceUrl: meta.sourceUrl,
    license: meta.license,
    syncedAt: new Date().toISOString(),
    serviceStart: meta.serviceStart,
    serviceEnd: meta.serviceEnd,
    stops,
    stopsById,
    routes,
    routesById,
    tripsByRoute,
    routeStopIds,
    stopRouteIds,
    totalTripsInFeed,
  };
}

function getLocalZipPath(feedId: string): string {
  return path.join(getCacheDir(), `${feedId.replace(/[^a-z0-9_-]/gi, '_')}.zip`);
}

export async function syncBusFeed(
  entry: BusFeedCatalogEntry,
  options: { forceDownload?: boolean } = {}
): Promise<CityGtfsCache> {
  if (!entry.zipUrl) {
    throw new Error(`Feed "${entry.id}" does not have a public static GTFS ZIP download.`);
  }

  const existingInFlight = inFlightSyncs.get(entry.id);
  if (existingInFlight) return existingInFlight;

  const task = (async (): Promise<CityGtfsCache> => {
    try {
      const cacheDir = getCacheDir();
      fs.mkdirSync(cacheDir, { recursive: true });
      const localZipPath = getLocalZipPath(entry.id);

      let buffer: Buffer;
      const maxZipAgeMs = 24 * 60 * 60 * 1000;
      const hasFreshLocalZip =
        !options.forceDownload &&
        fs.existsSync(localZipPath) &&
        Date.now() - fs.statSync(localZipPath).mtimeMs < maxZipAgeMs;

      if (hasFreshLocalZip) {
        buffer = fs.readFileSync(localZipPath);
      } else {
        const urlsToTry = [entry.zipUrl, entry.mirrorUrl].filter(
          (u): u is string => Boolean(u && isSafePublicHttpUrl(u))
        );
        if (urlsToTry.length === 0) {
          throw new Error(`No safe public GTFS ZIP URL configured for "${entry.id}"`);
        }

        let lastErr: Error | null = null;
        let downloaded: Uint8Array | null = null;
        for (const u of urlsToTry) {
          try {
            const res = await safeFetch(u, {
              headers: { 'User-Agent': USER_AGENT },
              signal: AbortSignal.timeout(Math.max(getFetchTimeoutMs(), 45000)),
            });
            if (!res.ok) {
              throw new Error(`HTTP ${res.status}`);
            }
            downloaded = await readResponseBytesWithLimit(res, getMaxZipBytes());
            break;
          } catch (err) {
            lastErr = err instanceof Error ? err : new Error('Download failed');
          }
        }
        if (!downloaded) {
          throw new Error(
            `Failed to download GTFS ZIP for "${entry.id}": ${lastErr?.message || 'Unknown error'}`
          );
        }
        buffer = Buffer.from(downloaded);
        const tmpZipPath = `${localZipPath}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmpZipPath, buffer);
        fs.renameSync(tmpZipPath, localZipPath);
      }

      const cached = await parseGtfsZipBuffer(buffer, {
        id: entry.id,
        name: entry.name,
        state: entry.state,
        source: entry.source,
        sourceUrl: entry.sourceUrl,
        license: entry.license,
        serviceStart: entry.serviceStart,
        serviceEnd: entry.serviceEnd,
      });

      memoryStore.set(entry.id, cached);
      return cached;
    } finally {
      inFlightSyncs.delete(entry.id);
    }
  })();

  inFlightSyncs.set(entry.id, task);
  return task;
}

export function getCityCache(feedId: string): CityGtfsCache | undefined {
  return memoryStore.get(feedId);
}

export function listSyncedFeeds() {
  return Array.from(memoryStore.values()).map((c) => ({
    feedId: c.feedId,
    name: c.name,
    state: c.state,
    source: c.source,
    license: c.license,
    syncedAt: c.syncedAt,
    stopsCount: c.stops.length,
    routesCount: c.routes.length,
    tripsCount: c.totalTripsInFeed,
  }));
}

export function setCityCacheForTest(cache: CityGtfsCache): void {
  memoryStore.set(cache.feedId, cache);
}

export function clearCityCacheForTest(): void {
  memoryStore.clear();
}

export function queryViewport(
  feedId: string,
  bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number },
  limitStops = 600,
  limitRoutes = 40
) {
  const cache = memoryStore.get(feedId);
  if (!cache) return null;

  const stops = cache.stops
    .filter(
      (s) =>
        s.stop_lat >= bbox.minLat &&
        s.stop_lat <= bbox.maxLat &&
        s.stop_lon >= bbox.minLng &&
        s.stop_lon <= bbox.maxLng
    )
    .slice(0, limitStops);

  const routes = cache.routes
    .filter((r) =>
      r.shapeCoords.some(
        ([lat, lon]) =>
          lat >= bbox.minLat && lat <= bbox.maxLat && lon >= bbox.minLng && lon <= bbox.maxLng
      )
    )
    .slice(0, limitRoutes);

  return {
    feedId: cache.feedId,
    source: cache.source,
    sourceUrl: cache.sourceUrl,
    license: cache.license,
    syncedAt: cache.syncedAt,
    totalStopsInCity: cache.stops.length,
    totalRoutesInCity: cache.routes.length,
    totalTripsInCity: cache.totalTripsInFeed,
    stops,
    routes,
  };
}

export function searchRoutes(
  feedId: string,
  params: { q?: string; origin?: string; destination?: string; limit?: number; offset?: number }
) {
  const cache = memoryStore.get(feedId);
  if (!cache) return null;

  const q = (params.q || '').trim().toLowerCase();
  const originQ = (params.origin || '').trim().toLowerCase();
  const destQ = (params.destination || '').trim().toLowerCase();
  const limit = Math.min(Math.max(params.limit || 50, 1), 200);
  const offset = Math.max(params.offset || 0, 0);

  const matched = cache.routes.filter((r) => {
    if (originQ) {
      const originHit =
        (r.origin || '').toLowerCase().includes(originQ) ||
        r.route_long_name.toLowerCase().includes(originQ);
      const stopHit =
        !originHit &&
        Array.from(cache.routeStopIds.get(r.route_id) || []).some((sid) =>
          (cache.stopsById.get(sid)?.stop_name || '').toLowerCase().includes(originQ)
        );
      if (!originHit && !stopHit) return false;
    }
    if (destQ) {
      const destHit =
        (r.destination || '').toLowerCase().includes(destQ) ||
        r.route_long_name.toLowerCase().includes(destQ);
      const stopHit =
        !destHit &&
        Array.from(cache.routeStopIds.get(r.route_id) || []).some((sid) =>
          (cache.stopsById.get(sid)?.stop_name || '').toLowerCase().includes(destQ)
        );
      if (!destHit && !stopHit) return false;
    }
    if (q) {
      const basicHit =
        r.route_short_name.toLowerCase().includes(q) ||
        r.route_long_name.toLowerCase().includes(q) ||
        r.route_id.toLowerCase().includes(q) ||
        r.operator.toLowerCase().includes(q) ||
        (r.origin || '').toLowerCase().includes(q) ||
        (r.destination || '').toLowerCase().includes(q);
      if (!basicHit) return false;
    }
    return true;
  });

  return {
    feedId: cache.feedId,
    total: matched.length,
    offset,
    limit,
    routes: matched.slice(offset, offset + limit).map(({ shapeCoords: _, ...rest }) => rest),
  };
}

export function getRouteDetail(feedId: string, routeId: string) {
  const cache = memoryStore.get(feedId);
  if (!cache) return null;
  const route = cache.routesById.get(routeId);
  if (!route) return undefined;
  return {
    feedId: cache.feedId,
    source: cache.source,
    license: cache.license,
    syncedAt: cache.syncedAt,
    route,
    trips: cache.tripsByRoute.get(routeId) || [],
  };
}

export function searchStops(feedId: string, q: string, limit = 30) {
  const cache = memoryStore.get(feedId);
  if (!cache) return null;
  const needle = q.trim().toLowerCase();
  const max = Math.min(Math.max(limit, 1), 100);

  const stops = cache.stops
    .filter(
      (s) =>
        !needle ||
        s.stop_name.toLowerCase().includes(needle) ||
        s.stop_id.toLowerCase().includes(needle)
    )
    .slice(0, max)
    .map((s) => {
      const servingIds = Array.from(cache.stopRouteIds.get(s.stop_id) || []).slice(0, 20);
      return {
        ...s,
        routes: servingIds
          .map((rid) => cache.routesById.get(rid))
          .filter((r): r is StoredRoute => Boolean(r))
          .map((r) => ({
            route_id: r.route_id,
            route_short_name: r.route_short_name,
            route_color: r.route_color,
          })),
      };
    });

  return { feedId: cache.feedId, total: stops.length, stops };
}

export function findNearbyStops(
  feedId: string,
  lat: number,
  lng: number,
  radiusMeters = 1500,
  limit = 40
) {
  const cache = memoryStore.get(feedId);
  if (!cache) return null;
  const clampedRadius = Math.min(Math.max(radiusMeters, 100), 25000);
  const max = Math.min(Math.max(limit, 1), 100);

  const results = cache.stops
    .map((s) => ({
      ...s,
      distanceMeters: Math.round(haversineKm(lat, lng, s.stop_lat, s.stop_lon) * 1000),
    }))
    .filter((s) => s.distanceMeters <= clampedRadius)
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, max)
    .map((s) => {
      const servingIds = Array.from(cache.stopRouteIds.get(s.stop_id) || []).slice(0, 15);
      return {
        ...s,
        routes: servingIds
          .map((rid) => cache.routesById.get(rid))
          .filter((r): r is StoredRoute => Boolean(r))
          .map((r) => ({
            route_id: r.route_id,
            route_short_name: r.route_short_name,
            route_long_name: r.route_long_name,
            route_color: r.route_color,
          })),
      };
    });

  return { feedId: cache.feedId, lat, lng, radiusMeters: clampedRadius, stops: results };
}
