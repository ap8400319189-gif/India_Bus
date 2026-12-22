import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { parse } from 'csv-parse/sync';
import { BusFeedCatalogEntry } from './catalog.js';

export interface StoredStop {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
}

export interface StoredRoute {
  route_id: string;
  route_short_name: string;
  route_long_name: string;
  route_color: string;
  operator: string;
  shapeCoords: [number, number][];
}

export interface CityGtfsCache {
  feedId: string;
  source: string;
  license: string;
  syncedAt: string;
  stops: StoredStop[];
  routes: StoredRoute[];
}

const memoryStore = new Map<string, CityGtfsCache>();

function readZipCsv(zip: AdmZip, filename: string): Record<string, string>[] {
  const entry = zip.getEntries().find((e) => e.entryName.endsWith(filename));
  if (!entry) return [];
  const text = entry.getData().toString('utf8');
  return parse(text, { columns: true, skip_empty_lines: true, bom: true, trim: true });
}

export async function syncBusFeed(entry: BusFeedCatalogEntry): Promise<CityGtfsCache> {
  const cacheDir = process.env.DATA_CACHE_DIR || './.cache/gtfs';
  fs.mkdirSync(cacheDir, { recursive: true });
  const localZipPath = path.join(cacheDir, `${entry.id.replace(/[^a-z0-9_-]/gi, '_')}.zip`);

  const res = await fetch(entry.zipUrl);
  if (!res.ok) {
    throw new Error(`Failed to download GTFS ZIP from ${entry.zipUrl} (HTTP ${res.status})`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(localZipPath, buffer);

  const zip = new AdmZip(buffer);

  const rawAgencies = readZipCsv(zip, 'agency.txt');
  const agencyMap = new Map(rawAgencies.map((a) => [a.agency_id || 'default', a.agency_name || entry.name]));

  const rawStops = readZipCsv(zip, 'stops.txt');
  const stops: StoredStop[] = [];
  for (const s of rawStops) {
    const lat = Number(s.stop_lat);
    const lon = Number(s.stop_lon);
    if (!s.stop_id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    stops.push({ stop_id: s.stop_id, stop_name: s.stop_name || s.stop_id, stop_lat: lat, stop_lon: lon });
  }

  const shapePoints = new Map<string, { lat: number; lon: number; seq: number }[]>();
  for (const sh of readZipCsv(zip, 'shapes.txt')) {
    const lat = Number(sh.shape_pt_lat);
    const lon = Number(sh.shape_pt_lon);
    const seq = Number(sh.shape_pt_sequence);
    if (!sh.shape_id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const list = shapePoints.get(sh.shape_id) || [];
    list.push({ lat, lon, seq });
    shapePoints.set(sh.shape_id, list);
  }
  const shapesMap = new Map<string, [number, number][]>();
  shapePoints.forEach((pts, sid) => {
    pts.sort((a, b) => a.seq - b.seq);
    shapesMap.set(sid, pts.map((p) => [p.lat, p.lon]));
  });

  const routeShapeId = new Map<string, string>();
  for (const t of readZipCsv(zip, 'trips.txt')) {
    if (t.route_id && t.shape_id && !routeShapeId.has(t.route_id)) {
      routeShapeId.set(t.route_id, t.shape_id);
    }
  }

  const routes: StoredRoute[] = [];
  for (const r of readZipCsv(zip, 'routes.txt')) {
    if (r.route_type && Number(r.route_type) !== 3 && Number(r.route_type) !== 700) continue;
    const sid = routeShapeId.get(r.route_id);
    routes.push({
      route_id: r.route_id,
      route_short_name: r.route_short_name || r.route_long_name || r.route_id,
      route_long_name: r.route_long_name || r.route_short_name || r.route_id,
      route_color: r.route_color ? `#${r.route_color.replace(/^#/, '')}` : '#4776E6',
      operator: agencyMap.get(r.agency_id || 'default') || entry.name,
      shapeCoords: (sid && shapesMap.get(sid)) || [],
    });
  }

  const cached: CityGtfsCache = {
    feedId: entry.id,
    source: entry.source,
    license: entry.license,
    syncedAt: new Date().toISOString(),
    stops,
    routes,
  };

  memoryStore.set(entry.id, cached);
  return cached;
}

export function getCityCache(feedId: string): CityGtfsCache | undefined {
  return memoryStore.get(feedId);
}

export function queryViewport(
  feedId: string,
  bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number },
  limitStops = 500,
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
    license: cache.license,
    syncedAt: cache.syncedAt,
    totalStopsInCity: cache.stops.length,
    totalRoutesInCity: cache.routes.length,
    stops,
    routes,
  };
}
