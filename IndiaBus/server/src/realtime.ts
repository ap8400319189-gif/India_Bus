import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { getBusFeedCatalog } from './catalog.js';
import { getCityCache } from './gtfsStore.js';
import {
  USER_AGENT,
  getFetchTimeoutMs,
  getMaxRtBytes,
  getRtCacheTtlMs,
  getRtStaleRetainMs,
  getStaleThresholdSec,
  isSafePublicHttpUrl,
  isValidCoord,
  readResponseBytesWithLimit,
  redactSecrets,
  safeFetch,
} from './config.js';

export type TrackingStatus = 'LIVE' | 'DELAYED' | 'SCHEDULED' | 'UNAVAILABLE';

export interface DecodedStopTimeUpdate {
  stopSequence?: number;
  stopId?: string;
  stopName?: string;
  arrivalTime?: number;
  arrivalDelaySec?: number;
  departureTime?: number;
  departureDelaySec?: number;
  scheduleRelationship?: string;
}

export interface DecodedTripUpdate {
  entityId: string;
  tripId?: string;
  routeId?: string;
  vehicleId?: string;
  startDate?: string;
  scheduleRelationship?: string;
  delaySec?: number;
  timestamp?: number;
  stopTimeUpdates: DecodedStopTimeUpdate[];
}

export interface DecodedServiceAlert {
  id: string;
  headerText: string;
  descriptionText?: string;
  url?: string;
  cause?: string;
  effect?: string;
  severityLevel?: string;
  activePeriods: { start?: number; end?: number }[];
  informedEntities: { agencyId?: string; routeId?: string; stopId?: string; tripId?: string }[];
}

export interface DecodedVehicle {
  vehicleId: string;
  label?: string;
  licensePlate?: string;
  routeId?: string;
  routeShortName?: string;
  routeLongName?: string;
  routeColor?: string;
  operator?: string;
  origin?: string | null;
  destination?: string | null;
  tripId?: string;
  directionId?: number;
  startDate?: string;
  scheduleRelationship?: string;
  lat: number;
  lng: number;
  speedMps?: number;
  bearing?: number;
  currentStopSequence?: number;
  currentStopId?: string;
  currentStopName?: string;
  currentStatus?: string;
  nextStopId?: string;
  nextStopName?: string;
  etaSec?: number;
  delaySec?: number;
  congestionLevel?: string;
  occupancyStatus?: string;
  ac?: boolean;
  electric?: boolean;
  lowFloor?: boolean;
  serviceClass?: string;
  depot?: string;
  sourceTimestamp: number;
  freshnessSec: number;
  isStale: boolean;
  trackingStatus: TrackingStatus;
}

export interface LiveFeedResponse {
  cityId: string;
  mode: 'live' | 'schedule_only';
  trackingStatus: TrackingStatus;
  source: string;
  attribution?: string;
  lastUpdated: string;
  feedTimestamp: number | null;
  staleThresholdSec: number;
  totalVehicles: number;
  liveCount: number;
  delayedCount: number;
  tripUpdatesCount: number;
  vehicles: DecodedVehicle[];
  cached?: boolean;
  error?: string;
}

export interface TripUpdatesResponse {
  cityId: string;
  mode: 'live' | 'unavailable';
  source: string;
  lastUpdated: string;
  feedTimestamp: number | null;
  tripUpdates: DecodedTripUpdate[];
  error?: string;
}

export interface ServiceAlertsResponse {
  cityId: string;
  source: string;
  lastUpdated: string;
  feedTimestamp: number | null;
  alerts: DecodedServiceAlert[];
  error?: string;
}

export interface LiveFeedHealthSummary {
  id: string;
  name: string;
  state: string;
  operator: string;
  hasStaticFeed: boolean;
  hasLiveFeed: boolean;
  statusUrl?: string;
  attribution?: string;
  ok: boolean;
  trackingStatus: TrackingStatus;
  vehicles: number | null;
  onTrip: number | null;
  onRoute: number | null;
  tripUpdates: number | null;
  newestFixAgeSec: number | null;
  generatedIso: string | null;
  error?: string;
}

interface RealtimeTargets {
  vehiclePositionsUrl?: string;
  tripUpdatesUrl?: string;
  serviceAlertsUrl?: string;
  vehiclesInfoUrl?: string;
  headers?: Record<string, string>;
  secretValues: (string | undefined)[];
  source: string;
  attribution?: string;
}

interface VehicleInfoEntry {
  ac?: boolean;
  electric?: boolean;
  low_floor?: boolean;
  service?: string;
  depot?: string;
  operator?: string;
}

interface CacheEntry<T> {
  data: T;
  fetchedAtMs: number;
  expiresAtMs: number;
}

const vpCache = new Map<string, CacheEntry<LiveFeedResponse>>();
const tuCache = new Map<string, CacheEntry<TripUpdatesResponse>>();
const alertsCache = new Map<string, CacheEntry<ServiceAlertsResponse>>();
const vehiclesInfoCache = new Map<string, CacheEntry<Record<string, VehicleInfoEntry>>>();
const inFlightVp = new Map<string, Promise<LiveFeedResponse>>();
const inFlightTu = new Map<string, Promise<TripUpdatesResponse>>();
const inFlightAlerts = new Map<string, Promise<ServiceAlertsResponse>>();
let statusOverviewCache: { data: LiveFeedHealthSummary[]; expiresAt: number } | null = null;

/** Safely convert protobufjs Long / number / string timestamps to Unix seconds. */
export function toUnixSec(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    // Detect accidental millisecond timestamps (> year 2286 in seconds)
    return value > 1e11 ? Math.floor(value / 1000) : Math.floor(value);
  }
  if (typeof value === 'string') {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0
      ? parsed > 1e11
        ? Math.floor(parsed / 1000)
        : Math.floor(parsed)
      : null;
  }
  if (typeof value === 'object' && value !== null && 'toNumber' in value) {
    const n = (value as { toNumber: () => number }).toNumber();
    return Number.isFinite(n) && n > 0 ? (n > 1e11 ? Math.floor(n / 1000) : Math.floor(n)) : null;
  }
  return null;
}

function enumName(enumObj: Record<number, string> | undefined, val: number | null | undefined): string | undefined {
  if (val === null || val === undefined || !enumObj) return undefined;
  return enumObj[val];
}

function pickTranslation(translated: { translation?: { text?: string | null; language?: string | null }[] | null } | null | undefined): string {
  const list = translated?.translation || [];
  if (list.length === 0) return '';
  const en = list.find((t) => (t.language || '').toLowerCase().startsWith('en') && t.text);
  return (en?.text || list.find((t) => t.text)?.text || '').trim();
}

export function decodeVehiclePositionsBuffer(
  buffer: Uint8Array,
  options: { nowSec?: number; staleThresholdSec?: number } = {}
): { feedTimestamp: number; vehicles: DecodedVehicle[]; droppedInvalid: number; droppedDuplicate: number } {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const staleSec = options.staleThresholdSec ?? getStaleThresholdSec();

  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(buffer);
  const feedTs = toUnixSec(feed.header?.timestamp) ?? nowSec;

  const vpEnum = GtfsRealtimeBindings.transit_realtime.VehiclePosition;
  const tripEnum = GtfsRealtimeBindings.transit_realtime.TripDescriptor;

  const byVehicleId = new Map<string, DecodedVehicle>();
  let droppedInvalid = 0;
  let droppedDuplicate = 0;

  for (const entity of feed.entity || []) {
    const vp = entity.vehicle;
    const pos = vp?.position;
    if (!vp || !pos || !isValidCoord(pos.latitude, pos.longitude)) {
      droppedInvalid++;
      continue;
    }

    const rawVehicleId = (vp.vehicle?.id || vp.vehicle?.label || entity.id || '').trim();
    if (!rawVehicleId) {
      droppedInvalid++;
      continue;
    }

    let srcTs = toUnixSec(vp.timestamp) ?? feedTs;
    // Drop grossly future-dated timestamps (>10m ahead), clamp minor clock skew (>60s)
    if (srcTs > nowSec + 600) {
      droppedInvalid++;
      continue;
    }
    if (srcTs > nowSec) srcTs = nowSec;

    const freshnessSec = Math.max(0, nowSec - srcTs);
    const isStale = freshnessSec > staleSec;
    const speedRaw = typeof pos.speed === 'number' && Number.isFinite(pos.speed) && pos.speed >= 0 ? pos.speed : undefined;
    const bearingRaw =
      typeof pos.bearing === 'number' && Number.isFinite(pos.bearing) && pos.bearing >= 0 && pos.bearing <= 360
        ? pos.bearing
        : undefined;

    const decoded: DecodedVehicle = {
      vehicleId: rawVehicleId,
      label: vp.vehicle?.label?.trim() || undefined,
      licensePlate: vp.vehicle?.licensePlate?.trim() || undefined,
      routeId: vp.trip?.routeId?.trim() || undefined,
      tripId: vp.trip?.tripId?.trim() || undefined,
      directionId: typeof vp.trip?.directionId === 'number' ? vp.trip.directionId : undefined,
      startDate: vp.trip?.startDate?.trim() || undefined,
      scheduleRelationship: enumName(tripEnum.ScheduleRelationship as unknown as Record<number, string>, vp.trip?.scheduleRelationship),
      lat: pos.latitude,
      lng: pos.longitude,
      speedMps: speedRaw,
      bearing: bearingRaw,
      currentStopSequence:
        typeof vp.currentStopSequence === 'number' ? vp.currentStopSequence : undefined,
      currentStopId: vp.stopId?.trim() || undefined,
      currentStatus: enumName(vpEnum.VehicleStopStatus as unknown as Record<number, string>, vp.currentStatus),
      congestionLevel: enumName(vpEnum.CongestionLevel as unknown as Record<number, string>, vp.congestionLevel),
      occupancyStatus: enumName(vpEnum.OccupancyStatus as unknown as Record<number, string>, vp.occupancyStatus),
      sourceTimestamp: srcTs,
      freshnessSec,
      isStale,
      trackingStatus: isStale ? 'DELAYED' : 'LIVE',
    };

    const existing = byVehicleId.get(rawVehicleId);
    if (existing) {
      droppedDuplicate++;
      if (decoded.sourceTimestamp >= existing.sourceTimestamp) {
        byVehicleId.set(rawVehicleId, decoded);
      }
    } else {
      byVehicleId.set(rawVehicleId, decoded);
    }
  }

  return {
    feedTimestamp: feedTs,
    vehicles: Array.from(byVehicleId.values()),
    droppedInvalid,
    droppedDuplicate,
  };
}

export function decodeTripUpdatesBuffer(
  buffer: Uint8Array,
  options: { nowSec?: number } = {}
): { feedTimestamp: number; tripUpdates: DecodedTripUpdate[] } {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(buffer);
  const feedTs = toUnixSec(feed.header?.timestamp) ?? nowSec;

  const tripEnum = GtfsRealtimeBindings.transit_realtime.TripDescriptor;
  const stuEnum = GtfsRealtimeBindings.transit_realtime.TripUpdate.StopTimeUpdate;

  const tripUpdates: DecodedTripUpdate[] = [];
  for (const entity of feed.entity || []) {
    const tu = entity.tripUpdate;
    if (!tu) continue;

    const entityVehicleId =
      tu.vehicle?.id?.trim() ||
      tu.vehicle?.label?.trim() ||
      (entity.id?.startsWith('tu-') ? entity.id.slice(3).trim() : undefined);

    const stopTimeUpdates: DecodedStopTimeUpdate[] = (tu.stopTimeUpdate || [])
      .map((stu) => ({
        stopSequence: typeof stu.stopSequence === 'number' ? stu.stopSequence : undefined,
        stopId: stu.stopId?.trim() || undefined,
        arrivalTime: toUnixSec(stu.arrival?.time) ?? undefined,
        arrivalDelaySec:
          typeof stu.arrival?.delay === 'number' && Number.isFinite(stu.arrival.delay)
            ? stu.arrival.delay
            : undefined,
        departureTime: toUnixSec(stu.departure?.time) ?? undefined,
        departureDelaySec:
          typeof stu.departure?.delay === 'number' && Number.isFinite(stu.departure.delay)
            ? stu.departure.delay
            : undefined,
        scheduleRelationship: enumName(
          stuEnum.ScheduleRelationship as unknown as Record<number, string>,
          stu.scheduleRelationship
        ),
      }))
      .sort((a, b) => (a.stopSequence ?? 0) - (b.stopSequence ?? 0));

    tripUpdates.push({
      entityId: entity.id || tu.trip?.tripId || '',
      tripId: tu.trip?.tripId?.trim() || undefined,
      routeId: tu.trip?.routeId?.trim() || undefined,
      vehicleId: entityVehicleId || undefined,
      startDate: tu.trip?.startDate?.trim() || undefined,
      scheduleRelationship: enumName(
        tripEnum.ScheduleRelationship as unknown as Record<number, string>,
        tu.trip?.scheduleRelationship
      ),
      delaySec: typeof tu.delay === 'number' && Number.isFinite(tu.delay) ? tu.delay : undefined,
      timestamp: toUnixSec(tu.timestamp) ?? feedTs,
      stopTimeUpdates,
    });
  }

  return { feedTimestamp: feedTs, tripUpdates };
}

export function decodeServiceAlertsBuffer(
  buffer: Uint8Array,
  options: { nowSec?: number } = {}
): { feedTimestamp: number; alerts: DecodedServiceAlert[] } {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const feed = GtfsRealtimeBindings.transit_realtime.FeedMessage.decode(buffer);
  const feedTs = toUnixSec(feed.header?.timestamp) ?? nowSec;

  const alertEnum = GtfsRealtimeBindings.transit_realtime.Alert;
  const alerts: DecodedServiceAlert[] = [];

  for (const entity of feed.entity || []) {
    const a = entity.alert;
    if (!a) continue;
    const headerText = pickTranslation(a.headerText) || pickTranslation(a.descriptionText);
    if (!headerText) continue;

    alerts.push({
      id: entity.id,
      headerText,
      descriptionText: pickTranslation(a.descriptionText) || undefined,
      url: pickTranslation(a.url) || undefined,
      cause: enumName(alertEnum.Cause as unknown as Record<number, string>, a.cause),
      effect: enumName(alertEnum.Effect as unknown as Record<number, string>, a.effect),
      severityLevel: enumName(alertEnum.SeverityLevel as unknown as Record<number, string>, a.severityLevel),
      activePeriods: (a.activePeriod || []).map((p) => ({
        start: toUnixSec(p.start) ?? undefined,
        end: toUnixSec(p.end) ?? undefined,
      })),
      informedEntities: (a.informedEntity || []).map((ie) => ({
        agencyId: ie.agencyId || undefined,
        routeId: ie.routeId || undefined,
        stopId: ie.stopId || undefined,
        tripId: ie.trip?.tripId || undefined,
      })),
    });
  }

  return { feedTimestamp: feedTs, alerts };
}

async function resolveRealtimeTargets(cityId: string): Promise<RealtimeTargets | null> {
  const lower = cityId.toLowerCase();

  // Official Delhi OTD / Transport Stack credentials take priority when configured
  if (lower === 'delhi') {
    const otdUrl = process.env.DELHI_OTD_RT_URL?.trim();
    const otdKey = process.env.DELHI_OTD_API_KEY?.trim();
    const keyParam = process.env.DELHI_OTD_KEY_PARAM?.trim() || 'key';
    const keyLoc = (process.env.DELHI_OTD_KEY_LOCATION?.trim() || '').toLowerCase();
    const useHeader =
      keyLoc === 'header' || (keyLoc !== 'query' && (keyParam.includes('-') || keyParam.toLowerCase() === 'authorization'));

    if (otdUrl && otdKey && isSafePublicHttpUrl(otdUrl)) {
      const headers: Record<string, string> = {};
      let vpUrl = otdUrl;
      let tuUrl = process.env.DELHI_OTD_TRIP_UPDATES_URL?.trim();
      let alertUrl = process.env.DELHI_OTD_ALERTS_URL?.trim();

      if (useHeader) {
        headers[keyParam] = otdKey;
      } else {
        const u = new URL(otdUrl);
        u.searchParams.set(keyParam, otdKey);
        vpUrl = u.toString();
        if (tuUrl && isSafePublicHttpUrl(tuUrl)) {
          const tu = new URL(tuUrl);
          tu.searchParams.set(keyParam, otdKey);
          tuUrl = tu.toString();
        }
        if (alertUrl && isSafePublicHttpUrl(alertUrl)) {
          const al = new URL(alertUrl);
          al.searchParams.set(keyParam, otdKey);
          alertUrl = al.toString();
        }
      }

      return {
        vehiclePositionsUrl: vpUrl,
        tripUpdatesUrl: tuUrl && isSafePublicHttpUrl(tuUrl) ? tuUrl : undefined,
        serviceAlertsUrl: alertUrl && isSafePublicHttpUrl(alertUrl) ? alertUrl : undefined,
        headers,
        secretValues: [otdKey],
        source: 'Delhi Transport Stack / OTD (Official GTFS-RT)',
        attribution: 'Official live bus data: DTC / Transport Department, GNCTD',
      };
    }

    const fallbackUrl = process.env.DELHI_FALLBACK_RT_URL?.trim();
    if (fallbackUrl && isSafePublicHttpUrl(fallbackUrl)) {
      return {
        vehiclePositionsUrl: fallbackUrl,
        secretValues: [],
        source: 'Configured Custom GTFS-RT Feed',
        attribution: 'Configured third-party GTFS-RT feed',
      };
    }
  }

  // Public GTFS-Realtime feeds listed in the verified India_GTFS catalog (all live bus feeds)
  const catalog = await getBusFeedCatalog().catch(() => null);
  const entry = catalog?.coveredBusFeeds.find((f) => f.id === cityId);
  if (entry?.hasLiveFeed && entry.liveFeedUrl && isSafePublicHttpUrl(entry.liveFeedUrl)) {
    return {
      vehiclePositionsUrl: entry.liveFeedUrl,
      tripUpdatesUrl: entry.tripUpdatesUrl,
      serviceAlertsUrl: entry.serviceAlertsUrl,
      vehiclesInfoUrl: entry.vehiclesInfoUrl,
      secretValues: [],
      source: `${entry.agencies[0] || entry.name} (GTFS-RT via reclaim.city)`,
      attribution: entry.liveAttribution || `Live bus data: ${entry.name}, via reclaim.city`,
    };
  }

  // Check metro alert-only feeds if caller requests alerts for e.g. "delhi-india-metro"
  const alertEntry = catalog?.alertFeeds.find((f) => f.id === cityId);
  if (alertEntry) {
    return {
      serviceAlertsUrl: alertEntry.serviceAlertsUrl,
      secretValues: [],
      source: alertEntry.source,
      attribution: alertEntry.source,
    };
  }

  return null;
}

async function fetchVehiclesInfo(
  cityId: string,
  url: string | undefined
): Promise<Record<string, VehicleInfoEntry>> {
  if (!url || !isSafePublicHttpUrl(url)) return {};
  const cached = vehiclesInfoCache.get(cityId);
  if (cached && Date.now() < cached.expiresAtMs) return cached.data;
  try {
    const res = await safeFetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return {};
    const bytes = await readResponseBytesWithLimit(res, 5 * 1024 * 1024);
    const json = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as { v?: Record<string, VehicleInfoEntry> };
    const map = json && typeof json.v === 'object' && json.v ? json.v : {};
    vehiclesInfoCache.set(cityId, { data: map, fetchedAtMs: Date.now(), expiresAtMs: Date.now() + 60000 });
    return map;
  } catch {
    return cached?.data || {};
  }
}

function enrichVehiclesWithContext(
  cityId: string,
  vehicles: DecodedVehicle[],
  tripUpdates: DecodedTripUpdate[],
  nowSec: number,
  staleSec: number,
  vehicleInfoMap: Record<string, VehicleInfoEntry> = {}
): DecodedVehicle[] {
  const staticCache = getCityCache(cityId);
  const tuByTrip = new Map<string, DecodedTripUpdate>();
  const tuByVehicle = new Map<string, DecodedTripUpdate>();
  for (const tu of tripUpdates) {
    if (tu.tripId) tuByTrip.set(tu.tripId, tu);
    if (tu.vehicleId) tuByVehicle.set(tu.vehicleId, tu);
  }

  return vehicles.map((v) => {
    const freshnessSec = Math.max(0, nowSec - v.sourceTimestamp);
    const isStale = freshnessSec > staleSec;
    const tu = (v.tripId && tuByTrip.get(v.tripId)) || tuByVehicle.get(v.vehicleId);
    const info = vehicleInfoMap[v.vehicleId];

    const routeId = v.routeId || tu?.routeId;
    const tripId = v.tripId || tu?.tripId;
    const routeMeta = routeId && staticCache ? staticCache.routesById.get(routeId) : undefined;
    const currentStopName =
      v.currentStopId && staticCache ? staticCache.stopsById.get(v.currentStopId)?.stop_name : undefined;

    // Pick the next upcoming StopTimeUpdate strictly from actual TripUpdates data
    const nextStu = tu?.stopTimeUpdates.find(
      (s) => (s.arrivalTime ?? s.departureTime ?? 0) >= nowSec - 30
    );
    const nextStopId = nextStu?.stopId;
    const nextStopName =
      nextStopId && staticCache ? staticCache.stopsById.get(nextStopId)?.stop_name : undefined;

    return {
      ...v,
      routeId,
      tripId,
      routeShortName: routeMeta?.route_short_name || v.routeShortName || routeId,
      routeLongName: routeMeta?.route_long_name || v.routeLongName,
      routeColor: routeMeta?.route_color || v.routeColor,
      operator: info?.operator || routeMeta?.operator || v.operator,
      origin: routeMeta?.origin ?? null,
      destination: routeMeta?.destination ?? null,
      currentStopName: currentStopName || v.currentStopName,
      nextStopId: nextStopId || v.nextStopId,
      nextStopName: nextStopName || v.nextStopName,
      etaSec: nextStu?.arrivalTime ?? nextStu?.departureTime ?? v.etaSec,
      delaySec: nextStu?.arrivalDelaySec ?? nextStu?.departureDelaySec ?? tu?.delaySec ?? v.delaySec,
      ac: typeof info?.ac === 'boolean' ? info.ac : v.ac,
      electric: typeof info?.electric === 'boolean' ? info.electric : v.electric,
      lowFloor: typeof info?.low_floor === 'boolean' ? info.low_floor : v.lowFloor,
      serviceClass: typeof info?.service === 'string' ? info.service : v.serviceClass,
      depot: typeof info?.depot === 'string' ? info.depot : v.depot,
      freshnessSec,
      isStale,
      trackingStatus: isStale ? 'DELAYED' : 'LIVE',
    };
  });
}

function finalizeLiveResponse(
  base: LiveFeedResponse,
  bbox?: { minLat: number; minLng: number; maxLat: number; maxLng: number },
  filters?: { q?: string; routeId?: string; status?: string },
  limit?: number
): LiveFeedResponse {
  const nowSec = Math.floor(Date.now() / 1000);
  const staleSec = base.staleThresholdSec;
  const q = (filters?.q || '').trim().toLowerCase();
  const routeIdFilter = (filters?.routeId || '').trim();
  const statusFilter = (filters?.status || '').trim().toUpperCase();

  const updated = base.vehicles.map((v) => {
    const freshnessSec = Math.max(0, nowSec - v.sourceTimestamp);
    const isStale = freshnessSec > staleSec;
    return {
      ...v,
      freshnessSec,
      isStale,
      trackingStatus: (isStale ? 'DELAYED' : 'LIVE') as TrackingStatus,
    };
  });

  let filtered = updated;
  if (bbox) {
    filtered = filtered.filter(
      (v) => v.lat >= bbox.minLat && v.lat <= bbox.maxLat && v.lng >= bbox.minLng && v.lng <= bbox.maxLng
    );
  }
  if (routeIdFilter) {
    filtered = filtered.filter((v) => v.routeId === routeIdFilter);
  }
  if (statusFilter === 'LIVE' || statusFilter === 'DELAYED') {
    filtered = filtered.filter((v) => v.trackingStatus === statusFilter);
  }
  if (q) {
    filtered = filtered.filter(
      (v) =>
        v.vehicleId.toLowerCase().includes(q) ||
        (v.label || '').toLowerCase().includes(q) ||
        (v.licensePlate || '').toLowerCase().includes(q) ||
        (v.routeId || '').toLowerCase().includes(q) ||
        (v.routeShortName || '').toLowerCase().includes(q) ||
        (v.routeLongName || '').toLowerCase().includes(q) ||
        (v.origin || '').toLowerCase().includes(q) ||
        (v.destination || '').toLowerCase().includes(q) ||
        (v.nextStopName || '').toLowerCase().includes(q)
    );
  }

  const liveCount = updated.filter((v) => v.trackingStatus === 'LIVE').length;
  const delayedCount = updated.filter((v) => v.trackingStatus === 'DELAYED').length;
  const overallStatus: TrackingStatus =
    base.mode === 'schedule_only'
      ? base.trackingStatus
      : liveCount > 0
      ? 'LIVE'
      : delayedCount > 0
      ? 'DELAYED'
      : 'UNAVAILABLE';

  const maxOut = limit && Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 10000) : 10000;

  return {
    ...base,
    trackingStatus: overallStatus,
    totalVehicles: updated.length,
    liveCount,
    delayedCount,
    vehicles: filtered.slice(0, maxOut),
  };
}

export async function getTripUpdates(cityId: string): Promise<TripUpdatesResponse> {
  const ttlMs = getRtCacheTtlMs();
  const cached = tuCache.get(cityId);
  if (cached && Date.now() < cached.expiresAtMs) {
    return cached.data;
  }
  const existing = inFlightTu.get(cityId);
  if (existing) return existing;

  const task = (async (): Promise<TripUpdatesResponse> => {
    const target = await resolveRealtimeTargets(cityId);
    if (!target?.tripUpdatesUrl) {
      return {
        cityId,
        mode: 'unavailable',
        source: target?.source || 'No GTFS-RT TripUpdates feed available for this city',
        lastUpdated: new Date().toISOString(),
        feedTimestamp: null,
        tripUpdates: [],
      };
    }

    try {
      const res = await safeFetch(target.tripUpdatesUrl, {
        headers: { 'User-Agent': USER_AGENT, ...(target.headers || {}) },
        signal: AbortSignal.timeout(getFetchTimeoutMs()),
      });
      if (!res.ok) throw new Error(`GTFS-RT TripUpdates returned HTTP ${res.status}`);
      const bytes = await readResponseBytesWithLimit(res, getMaxRtBytes());
      const decoded = decodeTripUpdatesBuffer(bytes);
      const staticCache = getCityCache(cityId);
      const enriched = staticCache
        ? decoded.tripUpdates.map((tu) => ({
            ...tu,
            stopTimeUpdates: tu.stopTimeUpdates.map((stu) => ({
              ...stu,
              stopName: stu.stopId ? staticCache.stopsById.get(stu.stopId)?.stop_name : undefined,
            })),
          }))
        : decoded.tripUpdates;

      const payload: TripUpdatesResponse = {
        cityId,
        mode: 'live',
        source: target.source,
        lastUpdated: new Date().toISOString(),
        feedTimestamp: decoded.feedTimestamp,
        tripUpdates: enriched,
      };
      tuCache.set(cityId, { data: payload, fetchedAtMs: Date.now(), expiresAtMs: Date.now() + ttlMs });
      return payload;
    } catch (err) {
      const msg = redactSecrets(
        err instanceof Error ? err.message : 'Failed to decode TripUpdates',
        target.secretValues
      );
      if (cached && Date.now() - cached.fetchedAtMs < getRtStaleRetainMs()) {
        return { ...cached.data, error: `Using cached TripUpdates (${msg})` };
      }
      return {
        cityId,
        mode: 'unavailable',
        source: target.source,
        lastUpdated: new Date().toISOString(),
        feedTimestamp: null,
        tripUpdates: [],
        error: msg,
      };
    } finally {
      inFlightTu.delete(cityId);
    }
  })();

  inFlightTu.set(cityId, task);
  return task;
}

export async function getServiceAlerts(cityId: string): Promise<ServiceAlertsResponse> {
  const ttlMs = 60000;
  const cached = alertsCache.get(cityId);
  if (cached && Date.now() < cached.expiresAtMs) {
    return cached.data;
  }
  const existing = inFlightAlerts.get(cityId);
  if (existing) return existing;

  const task = (async (): Promise<ServiceAlertsResponse> => {
    const target = await resolveRealtimeTargets(cityId);
    if (!target?.serviceAlertsUrl) {
      return {
        cityId,
        source: 'No public GTFS-RT ServiceAlerts feed published for this bus network',
        lastUpdated: new Date().toISOString(),
        feedTimestamp: null,
        alerts: [],
      };
    }

    try {
      const res = await safeFetch(target.serviceAlertsUrl, {
        headers: { 'User-Agent': USER_AGENT, ...(target.headers || {}) },
        signal: AbortSignal.timeout(getFetchTimeoutMs()),
      });
      if (!res.ok) throw new Error(`GTFS-RT ServiceAlerts returned HTTP ${res.status}`);
      const bytes = await readResponseBytesWithLimit(res, getMaxRtBytes());
      const decoded = decodeServiceAlertsBuffer(bytes);
      const payload: ServiceAlertsResponse = {
        cityId,
        source: target.source,
        lastUpdated: new Date().toISOString(),
        feedTimestamp: decoded.feedTimestamp,
        alerts: decoded.alerts,
      };
      alertsCache.set(cityId, { data: payload, fetchedAtMs: Date.now(), expiresAtMs: Date.now() + ttlMs });
      return payload;
    } catch (err) {
      const msg = redactSecrets(
        err instanceof Error ? err.message : 'Failed to decode ServiceAlerts',
        target.secretValues
      );
      if (cached && Date.now() - cached.fetchedAtMs < getRtStaleRetainMs()) {
        return { ...cached.data, error: `Using cached ServiceAlerts (${msg})` };
      }
      return {
        cityId,
        source: target.source,
        lastUpdated: new Date().toISOString(),
        feedTimestamp: null,
        alerts: [],
        error: msg,
      };
    } finally {
      inFlightAlerts.delete(cityId);
    }
  })();

  inFlightAlerts.set(cityId, task);
  return task;
}

export async function getLiveVehicles(
  cityId: string,
  bbox?: { minLat: number; minLng: number; maxLat: number; maxLng: number },
  filters?: { q?: string; routeId?: string; status?: string; limit?: number }
): Promise<LiveFeedResponse> {
  const ttlMs = getRtCacheTtlMs();
  const staleSec = getStaleThresholdSec();

  const cached = vpCache.get(cityId);
  if (cached && Date.now() < cached.expiresAtMs) {
    return finalizeLiveResponse({ ...cached.data, cached: true }, bbox, filters, filters?.limit);
  }

  let fetchPromise = inFlightVp.get(cityId);
  if (!fetchPromise) {
    fetchPromise = (async (): Promise<LiveFeedResponse> => {
      const target = await resolveRealtimeTargets(cityId);
      if (!target?.vehiclePositionsUrl) {
        const hasStatic = Boolean(getCityCache(cityId));
        return {
          cityId,
          mode: 'schedule_only',
          trackingStatus: hasStatic ? 'SCHEDULED' : 'UNAVAILABLE',
          source: 'No live GTFS-RT VehiclePositions feed is published for this city',
          lastUpdated: new Date().toISOString(),
          feedTimestamp: null,
          staleThresholdSec: staleSec,
          totalVehicles: 0,
          liveCount: 0,
          delayedCount: 0,
          tripUpdatesCount: 0,
          vehicles: [],
        };
      }

      try {
        // Fetch VehiclePositions, TripUpdates, and optional vehicles_info concurrently
        const [vpRes, tuResp, infoMap] = await Promise.all([
          safeFetch(target.vehiclePositionsUrl, {
            headers: { 'User-Agent': USER_AGENT, ...(target.headers || {}) },
            signal: AbortSignal.timeout(getFetchTimeoutMs()),
          }),
          target.tripUpdatesUrl ? getTripUpdates(cityId).catch(() => null) : Promise.resolve(null),
          fetchVehiclesInfo(cityId, target.vehiclesInfoUrl),
        ]);

        if (!vpRes.ok) {
          throw new Error(`GTFS-RT upstream returned HTTP ${vpRes.status}`);
        }
        const bytes = await readResponseBytesWithLimit(vpRes, getMaxRtBytes());
        const nowSec = Math.floor(Date.now() / 1000);
        const decoded = decodeVehiclePositionsBuffer(bytes, { nowSec, staleThresholdSec: staleSec });
        const tripUpdates = tuResp?.tripUpdates || [];
        const enriched = enrichVehiclesWithContext(
          cityId,
          decoded.vehicles,
          tripUpdates,
          nowSec,
          staleSec,
          infoMap
        );

        const base: LiveFeedResponse = {
          cityId,
          mode: 'live',
          trackingStatus: enriched.some((v) => v.trackingStatus === 'LIVE')
            ? 'LIVE'
            : enriched.length > 0
            ? 'DELAYED'
            : 'UNAVAILABLE',
          source: target.source,
          attribution: target.attribution,
          lastUpdated: new Date().toISOString(),
          feedTimestamp: decoded.feedTimestamp,
          staleThresholdSec: staleSec,
          totalVehicles: enriched.length,
          liveCount: enriched.filter((v) => v.trackingStatus === 'LIVE').length,
          delayedCount: enriched.filter((v) => v.trackingStatus === 'DELAYED').length,
          tripUpdatesCount: tripUpdates.length,
          vehicles: enriched,
          cached: false,
        };
        vpCache.set(cityId, { data: base, fetchedAtMs: Date.now(), expiresAtMs: Date.now() + ttlMs });
        return base;
      } catch (err) {
        const msg = redactSecrets(
          err instanceof Error ? err.message : 'Failed to decode GTFS-RT protobuf',
          target.secretValues
        );
        // Retain last known positions briefly (explicitly flagged as cached/stale/error)
        if (cached && Date.now() - cached.fetchedAtMs < getRtStaleRetainMs()) {
          return {
            ...cached.data,
            cached: true,
            error: `Upstream temporarily unavailable (${msg}). Showing last received positions.`,
          };
        }
        return {
          cityId,
          mode: 'schedule_only',
          trackingStatus: getCityCache(cityId) ? 'SCHEDULED' : 'UNAVAILABLE',
          source: target.source,
          attribution: target.attribution,
          lastUpdated: new Date().toISOString(),
          feedTimestamp: null,
          staleThresholdSec: staleSec,
          totalVehicles: 0,
          liveCount: 0,
          delayedCount: 0,
          tripUpdatesCount: 0,
          vehicles: [],
          error: msg,
        };
      } finally {
        inFlightVp.delete(cityId);
      }
    })();
    inFlightVp.set(cityId, fetchPromise);
  }

  const base = await fetchPromise;
  return finalizeLiveResponse(base, bbox, filters, filters?.limit);
}

/**
 * Compute true age relative to current wall clock so a frozen upstream feed
 * (whose status.json stopped rewriting days ago) is honestly classified DELAYED.
 */
export function classifyFeedHealth(
  json: Record<string, unknown>,
  nowSec: number,
  staleThresholdSec: number
): { status: TrackingStatus; effectiveFixAgeSec: number | null; ok: boolean; vehicles: number | null } {
  const vehicles = typeof json.vehicles === 'number' ? json.vehicles : null;
  const reportedFixAge = typeof json.newest_fix_age_s === 'number' ? json.newest_fix_age_s : null;
  const parsedGenIso =
    typeof json.generated_iso === 'string' && Number.isFinite(Date.parse(json.generated_iso))
      ? Math.floor(Date.parse(json.generated_iso) / 1000)
      : null;
  const feedTime = toUnixSec(json.feed_time) ?? toUnixSec(json.generated) ?? parsedGenIso;
  const newestFixTs = toUnixSec(json.newest_fix);
  const ok = Boolean(json.ok);

  let effectiveFixAgeSec: number | null = reportedFixAge;
  if (newestFixTs !== null) {
    effectiveFixAgeSec = Math.max(0, nowSec - newestFixTs);
  } else if (feedTime !== null) {
    const feedAge = Math.max(0, nowSec - feedTime);
    effectiveFixAgeSec = reportedFixAge !== null ? Math.max(reportedFixAge, feedAge) : feedAge;
  }

  const status: TrackingStatus =
    !ok || vehicles === null || vehicles === 0
      ? 'UNAVAILABLE'
      : effectiveFixAgeSec !== null && effectiveFixAgeSec > staleThresholdSec
      ? 'DELAYED'
      : 'LIVE';

  return { status, effectiveFixAgeSec, ok, vehicles };
}

export async function getLiveFeedStatuses(): Promise<LiveFeedHealthSummary[]> {
  if (statusOverviewCache && Date.now() < statusOverviewCache.expiresAt) {
    return statusOverviewCache.data;
  }

  const catalog = await getBusFeedCatalog();
  const liveEntries = catalog.coveredBusFeeds.filter((f) => f.hasLiveFeed);
  const staleSec = getStaleThresholdSec();
  const nowSec = Math.floor(Date.now() / 1000);

  const summaries = await Promise.all(
    liveEntries.map(async (entry): Promise<LiveFeedHealthSummary> => {
      if (!entry.statusUrl || !isSafePublicHttpUrl(entry.statusUrl)) {
        return {
          id: entry.id,
          name: entry.name,
          state: entry.state,
          operator: entry.agencies[0] || entry.name,
          hasStaticFeed: entry.hasStaticFeed,
          hasLiveFeed: entry.hasLiveFeed,
          attribution: entry.liveAttribution,
          ok: false,
          trackingStatus: 'UNAVAILABLE',
          vehicles: null,
          onTrip: null,
          onRoute: null,
          tripUpdates: null,
          newestFixAgeSec: null,
          generatedIso: null,
          error: 'No status URL published',
        };
      }

      try {
        const res = await safeFetch(entry.statusUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as Record<string, unknown>;
        const health = classifyFeedHealth(json, nowSec, staleSec);
        return {
          id: entry.id,
          name: entry.name,
          state: entry.state,
          operator: entry.agencies[0] || entry.name,
          hasStaticFeed: entry.hasStaticFeed,
          hasLiveFeed: entry.hasLiveFeed,
          statusUrl: entry.statusUrl,
          attribution: entry.liveAttribution,
          ok: health.ok,
          trackingStatus: health.status,
          vehicles: health.vehicles,
          onTrip: typeof json.on_trip === 'number' ? json.on_trip : null,
          onRoute: typeof json.on_route === 'number' ? json.on_route : null,
          tripUpdates: typeof json.trip_updates === 'number' ? json.trip_updates : null,
          newestFixAgeSec: health.effectiveFixAgeSec,
          generatedIso: typeof json.generated_iso === 'string' ? json.generated_iso : null,
        };
      } catch (err) {
        return {
          id: entry.id,
          name: entry.name,
          state: entry.state,
          operator: entry.agencies[0] || entry.name,
          hasStaticFeed: entry.hasStaticFeed,
          hasLiveFeed: entry.hasLiveFeed,
          statusUrl: entry.statusUrl,
          attribution: entry.liveAttribution,
          ok: false,
          trackingStatus: 'UNAVAILABLE',
          vehicles: null,
          onTrip: null,
          onRoute: null,
          tripUpdates: null,
          newestFixAgeSec: null,
          generatedIso: null,
          error: err instanceof Error ? err.message : 'Status check failed',
        };
      }
    })
  );

  statusOverviewCache = { data: summaries, expiresAt: Date.now() + 25000 };
  return summaries;
}

export function clearRealtimeCacheForTest(): void {
  vpCache.clear();
  tuCache.clear();
  alertsCache.clear();
  vehiclesInfoCache.clear();
  inFlightVp.clear();
  inFlightTu.clear();
  inFlightAlerts.clear();
  statusOverviewCache = null;
}
