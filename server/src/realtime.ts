import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { getBusFeedCatalog } from './catalog.js';

export interface DecodedVehicle {
  vehicleId: string;
  routeId?: string;
  tripId?: string;
  lat: number;
  lng: number;
  speedMps?: number;
  bearing?: number;
  sourceTimestamp: number;
  freshnessSec: number;
  isStale: boolean;
}

export interface LiveFeedResponse {
  cityId: string;
  mode: 'live' | 'schedule_only';
  source: string;
  lastUpdated: string;
  feedTimestamp: number | null;
  staleThresholdSec: number;
  vehicles: DecodedVehicle[];
  error?: string;
}

const rtCache = new Map<string, { data: LiveFeedResponse; expiresAt: number }>();

async function resolveRealtimeUrl(cityId: string): Promise<{ url: string; source: string } | null> {
  if (cityId.toLowerCase().includes('delhi')) {
    const otdUrl = process.env.DELHI_OTD_RT_URL?.trim();
    const otdKey = process.env.DELHI_OTD_API_KEY?.trim();
    const keyParam = process.env.DELHI_OTD_KEY_PARAM?.trim() || 'key';
    if (otdUrl && otdKey) {
      const u = new URL(otdUrl);
      u.searchParams.set(keyParam, otdKey);
      return { url: u.toString(), source: 'Delhi Transport Stack / OTD (Official GTFS-RT)' };
    }
    const fallbackUrl = process.env.DELHI_FALLBACK_RT_URL?.trim();
    if (fallbackUrl) {
      return { url: fallbackUrl, source: 'Configured Third-Party GTFS-RT' };
    }
  }
  // Public feed listed in the catalog (third-party mirror), if there is one
  const catalog = await getBusFeedCatalog().catch(() => null);
  const url = catalog?.coveredBusFeeds.find((f) => f.id === cityId)?.liveFeedUrl;
  return url ? { url, source: 'reclaim.city GTFS-RT mirror (third party)' } : null;
}

export async function getLiveVehicles(
  cityId: string,
  bbox?: { minLat: number; minLng: number; maxLat: number; maxLng: number }
): Promise<LiveFeedResponse> {
  const ttlMs = Number(process.env.RT_CACHE_TTL_MS || 15000);
  const staleSec = Number(process.env.STALE_THRESHOLD_SEC || 180);

  const cached = rtCache.get(cityId);
  let base: LiveFeedResponse;

  if (cached && Date.now() < cached.expiresAt) {
    base = cached.data;
  } else {
    const target = await resolveRealtimeUrl(cityId);
    if (!target) {
      return {
        cityId,
        mode: 'schedule_only',
        source: 'No live GTFS-RT feed configured for this city',
        lastUpdated: new Date().toISOString(),
        feedTimestamp: null,
        staleThresholdSec: staleSec,
        vehicles: [],
      };
    }

    try {
      const res = await fetch(target.url);
      if (!res.ok) {
        throw new Error(`GTFS-RT upstream returned HTTP ${res.status}`);
      }
      const buffer = new Uint8Array(await res.arrayBuffer());
      const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(buffer);
      const nowSec = Math.floor(Date.now() / 1000);
      const feedTs = Number(feed.header?.timestamp || nowSec);

      const vehicles: DecodedVehicle[] = [];
      for (const entity of feed.entity || []) {
        const vp = entity.vehicle;
        const pos = vp?.position;
        if (!pos || typeof pos.latitude !== 'number' || typeof pos.longitude !== 'number') continue;

        const srcTs = Number(vp.timestamp || feedTs);
        const freshnessSec = Math.max(0, nowSec - srcTs);
        vehicles.push({
          vehicleId: vp.vehicle?.id || vp.vehicle?.label || entity.id,
          routeId: vp.trip?.routeId || undefined,
          tripId: vp.trip?.tripId || undefined,
          lat: pos.latitude,
          lng: pos.longitude,
          speedMps: typeof pos.speed === 'number' ? pos.speed : undefined,
          bearing: typeof pos.bearing === 'number' ? pos.bearing : undefined,
          sourceTimestamp: srcTs,
          freshnessSec,
          isStale: freshnessSec > staleSec,
        });
      }

      base = {
        cityId,
        mode: 'live',
        source: target.source,
        lastUpdated: new Date().toISOString(),
        feedTimestamp: feedTs,
        staleThresholdSec: staleSec,
        vehicles,
      };
      rtCache.set(cityId, { data: base, expiresAt: Date.now() + ttlMs });
    } catch (err) {
      return {
        cityId,
        mode: 'schedule_only',
        source: target.source,
        lastUpdated: new Date().toISOString(),
        feedTimestamp: null,
        staleThresholdSec: staleSec,
        vehicles: [],
        error: err instanceof Error ? err.message : 'Failed to decode GTFS-RT protobuf',
      };
    }
  }

  if (!bbox) return base;
  return {
    ...base,
    vehicles: base.vehicles.filter(
      (v) =>
        v.lat >= bbox.minLat &&
        v.lat <= bbox.maxLat &&
        v.lng >= bbox.minLng &&
        v.lng <= bbox.maxLng
    ),
  };
}
