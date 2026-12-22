const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:4000';

export interface Bbox {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
}

export interface ViewportData {
  feedId: string;
  source: string;
  license: string;
  syncedAt: string;
  totalStopsInCity: number;
  totalRoutesInCity: number;
  stops: { stop_id: string; stop_name: string; stop_lat: number; stop_lon: number }[];
  routes: {
    route_id: string;
    route_short_name: string;
    route_long_name: string;
    route_color: string;
    operator: string;
    shapeCoords: [number, number][];
  }[];
}

export interface LiveVehicle {
  vehicleId: string;
  routeId?: string;
  lat: number;
  lng: number;
  freshnessSec: number;
  isStale: boolean;
}

export interface LiveFeedPayload {
  cityId: string;
  mode: 'live' | 'schedule_only';
  source: string;
  lastUpdated: string;
  vehicles: LiveVehicle[];
  error?: string;
}

export async function fetchBusCatalog() {
  const res = await fetch(`${API_BASE}/api/catalog`);
  if (!res.ok) throw new Error(`Catalog HTTP ${res.status}`);
  return res.json();
}

export async function syncCityBusFeed(feedId: string) {
  const res = await fetch(`${API_BASE}/api/cities/${encodeURIComponent(feedId)}/sync`, {
    method: 'POST',
  });
  if (!res.ok) throw new Error(`Sync HTTP ${res.status}`);
  return res.json();
}

export async function fetchViewportTransit(feedId: string, bbox: Bbox): Promise<ViewportData> {
  const qs = new URLSearchParams({
    minLat: String(bbox.minLat),
    minLng: String(bbox.minLng),
    maxLat: String(bbox.maxLat),
    maxLng: String(bbox.maxLng),
  });
  const res = await fetch(`${API_BASE}/api/cities/${encodeURIComponent(feedId)}/viewport?${qs}`);
  if (!res.ok) throw new Error(`Viewport HTTP ${res.status}`);
  return res.json();
}

export async function fetchLiveBuses(feedId: string, bbox: Bbox): Promise<LiveFeedPayload> {
  const qs = new URLSearchParams({
    minLat: String(bbox.minLat),
    minLng: String(bbox.minLng),
    maxLat: String(bbox.maxLat),
    maxLng: String(bbox.maxLng),
  });
  const res = await fetch(`${API_BASE}/api/cities/${encodeURIComponent(feedId)}/live?${qs}`);
  if (!res.ok) throw new Error(`Live HTTP ${res.status}`);
  return res.json();
}

export function clusterPoints<T extends { lat: number; lng: number }>(
  items: T[],
  zoom: number
): { lat: number; lng: number; count: number; items: T[] }[] {
  if (zoom >= 14) {
    return items.map((item) => ({ lat: item.lat, lng: item.lng, count: 1, items: [item] }));
  }
  const cellDeg = zoom <= 10 ? 0.05 : zoom <= 12 ? 0.02 : 0.008;
  const buckets = new Map<string, T[]>();

  for (const item of items) {
    const key = `${Math.floor(item.lat / cellDeg)}:${Math.floor(item.lng / cellDeg)}`;
    const list = buckets.get(key) || [];
    list.push(item);
    buckets.set(key, list);
  }

  return Array.from(buckets.values()).map((group) => ({
    lat: group.reduce((s, x) => s + x.lat, 0) / group.length,
    lng: group.reduce((s, x) => s + x.lng, 0) / group.length,
    count: group.length,
    items: group,
  }));
}
