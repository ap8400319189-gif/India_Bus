import type { TrackingStatus } from '../types';

export const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export interface Bbox {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
}

export interface CatalogBusFeed {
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
  liveAttribution?: string;
}

export interface SyncedFeedSummary {
  feedId: string;
  name: string;
  state: string;
  source: string;
  license: string;
  syncedAt: string;
  stopsCount: number;
  routesCount: number;
  tripsCount: number;
}

export interface CatalogResponse {
  generated?: string;
  fetchedAt: string;
  sourceUrl: string;
  totalCatalogFeeds: number;
  coveredBusFeeds: CatalogBusFeed[];
  feedsWithoutStaticZip: { id: string; name: string; state: string; reason: string }[];
  uncoveredReferenceCities: { name: string; state: string; reason: string }[];
  alertFeeds: { id: string; name: string; state: string; serviceAlertsUrl: string; statusUrl?: string; source: string }[];
  syncedFeeds: SyncedFeedSummary[];
}

export interface BackendHealth {
  ok: boolean;
  service: string;
  timestamp: string;
  syncedFeedsCount: number;
  supabase: { configured: boolean; enabled: boolean };
  delhiOtdConfigured: boolean;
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

export interface ViewportRoute {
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

export interface ViewportData {
  feedId: string;
  source: string;
  sourceUrl?: string;
  license: string;
  syncedAt: string;
  totalStopsInCity: number;
  totalRoutesInCity: number;
  totalTripsInCity: number;
  stops: { stop_id: string; stop_name: string; stop_lat: number; stop_lon: number }[];
  routes: ViewportRoute[];
}

export interface RouteSearchResult {
  feedId: string;
  total: number;
  offset: number;
  limit: number;
  routes: Omit<ViewportRoute, 'shapeCoords'>[];
}

export interface RouteDetailResponse {
  feedId: string;
  source: string;
  license: string;
  syncedAt: string;
  route: ViewportRoute;
  trips: {
    trip_id: string;
    service_id: string;
    headsign?: string;
    direction_id?: 0 | 1;
    shape_id?: string;
    duration_min: number | null;
    stops: {
      stop_id: string;
      stop_name: string;
      stop_sequence: number;
      arrival_sec: number | null;
      departure_sec: number | null;
      arrival_time: string | null;
      departure_time: string | null;
    }[];
  }[];
}

export interface NearbyStopApiItem {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
  distanceMeters: number;
  routes: { route_id: string; route_short_name: string; route_long_name: string; route_color: string }[];
}

export interface LiveVehicle {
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

export interface LiveFeedPayload {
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
  vehicles: LiveVehicle[];
  cached?: boolean;
  error?: string;
}

export interface ServiceAlertItem {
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

export interface ServiceAlertsPayload {
  cityId: string;
  source: string;
  lastUpdated: string;
  feedTimestamp: number | null;
  alerts: ServiceAlertItem[];
  error?: string;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    signal: init?.signal ?? AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    let code: string | undefined;
    try {
      const body = (await res.json()) as { error?: string; code?: string };
      if (body?.error) msg = body.error;
      if (body?.code) code = body.code;
    } catch {
      if (res.status === 401) {
        msg = 'Authorization required. Enter your Admin Key in Admin & GTFS Pipeline (x-admin-key).';
      } else if (res.status === 403) {
        msg =
          'Request forbidden (HTTP 403). Verify CORS_ORIGIN / proxy rules and ADMIN_API_KEY configuration on the server.';
      }
    }
    throw new ApiError(msg, res.status, code);
  }
  return res.json() as Promise<T>;
}

export function fetchBackendHealth(): Promise<BackendHealth> {
  return fetchJson<BackendHealth>('/api/health');
}

export function fetchBusCatalog(refresh = false): Promise<CatalogResponse> {
  return fetchJson<CatalogResponse>(`/api/catalog${refresh ? '?refresh=1' : ''}`);
}

export function fetchLiveFeedStatuses(): Promise<{ checkedAt: string; feeds: LiveFeedHealthSummary[] }> {
  return fetchJson('/api/live/status');
}

export function syncCityBusFeed(
  feedId: string,
  options: { adminKey?: string; force?: boolean } = {}
): Promise<SyncedFeedSummary & { hasLiveFeed: boolean; supabaseSynced: boolean }> {
  const headers: Record<string, string> = {};
  if (options.adminKey?.trim()) headers['x-admin-key'] = options.adminKey.trim();
  return fetchJson(
    `/api/cities/${encodeURIComponent(feedId)}/sync${options.force ? '?force=1' : ''}`,
    {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(90000),
    }
  );
}

export function fetchViewportTransit(
  feedId: string,
  bbox: Bbox,
  limits?: { limitStops?: number; limitRoutes?: number }
): Promise<ViewportData> {
  const qs = new URLSearchParams({
    minLat: String(bbox.minLat),
    minLng: String(bbox.minLng),
    maxLat: String(bbox.maxLat),
    maxLng: String(bbox.maxLng),
  });
  if (limits?.limitStops) qs.set('limitStops', String(limits.limitStops));
  if (limits?.limitRoutes) qs.set('limitRoutes', String(limits.limitRoutes));
  return fetchJson<ViewportData>(`/api/cities/${encodeURIComponent(feedId)}/viewport?${qs}`);
}

export function searchBackendRoutes(
  feedId: string,
  params: { q?: string; origin?: string; destination?: string; limit?: number; offset?: number }
): Promise<RouteSearchResult> {
  const qs = new URLSearchParams();
  if (params.q) qs.set('q', params.q);
  if (params.origin) qs.set('origin', params.origin);
  if (params.destination) qs.set('destination', params.destination);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  return fetchJson<RouteSearchResult>(`/api/cities/${encodeURIComponent(feedId)}/routes?${qs}`);
}

export function fetchBackendRouteDetail(feedId: string, routeId: string): Promise<RouteDetailResponse> {
  return fetchJson<RouteDetailResponse>(
    `/api/cities/${encodeURIComponent(feedId)}/routes/${encodeURIComponent(routeId)}`
  );
}

export function fetchBackendNearbyStops(
  feedId: string,
  lat: number,
  lng: number,
  radiusMeters: number
): Promise<{ feedId: string; lat: number; lng: number; radiusMeters: number; stops: NearbyStopApiItem[] }> {
  const qs = new URLSearchParams({
    lat: String(lat),
    lng: String(lng),
    radius: String(radiusMeters),
  });
  return fetchJson(`/api/cities/${encodeURIComponent(feedId)}/stops/nearby?${qs}`);
}

export function fetchLiveBuses(
  feedId: string,
  bbox?: Bbox,
  filters?: { q?: string; routeId?: string; status?: string; limit?: number }
): Promise<LiveFeedPayload> {
  const qs = new URLSearchParams();
  if (bbox) {
    qs.set('minLat', String(bbox.minLat));
    qs.set('minLng', String(bbox.minLng));
    qs.set('maxLat', String(bbox.maxLat));
    qs.set('maxLng', String(bbox.maxLng));
  }
  if (filters?.q) qs.set('q', filters.q);
  if (filters?.routeId) qs.set('routeId', filters.routeId);
  if (filters?.status && filters.status !== 'ALL') qs.set('status', filters.status);
  if (filters?.limit) qs.set('limit', String(filters.limit));
  const query = qs.toString();
  return fetchJson<LiveFeedPayload>(
    `/api/cities/${encodeURIComponent(feedId)}/live${query ? `?${query}` : ''}`
  );
}

export function fetchServiceAlerts(feedId: string): Promise<ServiceAlertsPayload> {
  return fetchJson<ServiceAlertsPayload>(`/api/cities/${encodeURIComponent(feedId)}/alerts`);
}

export function clusterPoints<T extends { lat: number; lng: number }>(
  items: T[],
  zoom: number,
  clusterThresholdZoom = 13
): { lat: number; lng: number; count: number; items: T[] }[] {
  if (zoom >= clusterThresholdZoom || items.length <= 60) {
    return items.map((item) => ({ lat: item.lat, lng: item.lng, count: 1, items: [item] }));
  }
  const cellDeg = zoom <= 6 ? 0.8 : zoom <= 8 ? 0.25 : zoom <= 10 ? 0.06 : zoom <= 11 ? 0.03 : 0.015;
  const buckets = new Map<string, T[]>();

  for (const item of items) {
    const key = `${Math.floor(item.lat / cellDeg)}:${Math.floor(item.lng / cellDeg)}`;
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(item);
  }

  return Array.from(buckets.values()).map((group) => ({
    lat: group.reduce((s, x) => s + x.lat, 0) / group.length,
    lng: group.reduce((s, x) => s + x.lng, 0) / group.length,
    count: group.length,
    items: group,
  }));
}
