import { API_BASE } from './transitApi';

export type SimBusType = 'J' | 'G' | 'P';

export interface SimServerTime {
  iso: string;
  ist: string;
  minutesOfDay: number;
  timezone: 'Asia/Kolkata';
}

export interface SimKnownStop {
  name: string;
  lat: number;
  lon: number;
  isMajorCity: boolean;
}

export interface SimStopsPayload {
  simulated: true;
  trackingStatus: 'SIMULATED';
  note: string;
  sampleDataNote: string;
  serverTime: SimServerTime;
  majorCities: string[];
  stops: SimKnownStop[];
  totalStops: number;
}

export interface SimRouteSummary {
  route_no: string;
  name: string;
  viaStops: string[];
  isThroughHub: boolean;
  totalBaseMin: number;
  forwardTrips: number;
  returnTrips: number;
  totalTrips: number;
  stops: Array<{ name: string; lat: number; lon: number; base_offset_min: number }>;
}

export interface SimVehiclePosition {
  serviceNo: string;
  bus_no: string;
  type: SimBusType;
  typeLabel: string;
  route_no: string;
  routeName: string;
  viaStops: string[];
  direction: 0 | 1;
  from: string;
  to: string;
  depart: string;
  depart_min: number;
  duration_min: number;
  arrive: string;
  lat: number;
  lon: number;
  lng: number;
  bearing: number;
  prevStop: string;
  nextStop: string;
  minutesToNext: number;
  minutesToNextExact: number;
  segmentFraction: number;
  progress: number;
  elapsedMin: number;
  remainingMin: number;
  upcomingStops: string[];
  trackingStatus: 'SIMULATED';
  simulated: true;
  disclaimer: string;
}

export interface SimVehiclesPayload {
  simulated: true;
  trackingStatus: 'SIMULATED';
  note: string;
  sampleDataNote: string;
  serverTime: SimServerTime;
  count: number;
  totalRunning: number;
  typeCounts: Record<SimBusType, number>;
  vehicles: SimVehiclePosition[];
}

export interface SimStopTimeEntry {
  name: string;
  lat: number;
  lon: number;
  offsetMin: number;
  offsetMinDisplay: number;
  scheduledTime: string;
  isMajorCity: boolean;
  state: 'passed' | 'current' | 'next' | 'upcoming' | 'scheduled';
}

export interface SimBusDetail {
  serviceNo: string;
  bus_no: string;
  type: SimBusType;
  typeLabel: string;
  route_no: string;
  routeName: string;
  viaStops: string[];
  isThroughHub: boolean;
  direction: 0 | 1;
  from: string;
  to: string;
  depart: string;
  depart_min: number;
  duration_min: number;
  unroundedDurationMin: number;
  arrive: string;
  crossesMidnight: boolean;
  running: boolean;
  position: SimVehiclePosition | null;
  nextDepartureInMin: number | null;
  nextDepartureLabel: string | null;
  stops: SimStopTimeEntry[];
  path: Array<[number, number]>;
  majorCitiesOnRoute: string[];
  trackingStatus: 'SIMULATED';
  simulated: true;
  disclaimer: string;
}

export interface SimBusDetailPayload {
  simulated: true;
  trackingStatus: 'SIMULATED';
  note: string;
  sampleDataNote: string;
  serverTime: SimServerTime;
  bus: SimBusDetail;
}

export interface SimResolvedPlace {
  query: string;
  label: string;
  lat: number;
  lon: number;
  source: 'known_stop' | 'coordinates' | 'nominatim';
}

export interface SimSearchMatch {
  serviceNo: string;
  bus_no: string;
  type: SimBusType;
  typeLabel: string;
  route_no: string;
  routeName: string;
  viaStops: string[];
  from: string;
  to: string;
  depart: string;
  arrive: string;
  running: true;
  lat: number;
  lon: number;
  lng: number;
  bearing: number;
  prevStop: string;
  nextStop: string;
  minutesToNext: number;
  remainingKmApprox: number;
  etaToBoardingMin: number;
  fromRoadKmApprox: number;
  boardingTime: string;
  toRoadKmApprox: number | null;
  destArrivalTime: string | null;
  journeyDurationMin: number | null;
  boardingStopNearest: string;
  trackingStatus: 'SIMULATED';
  simulated: true;
}

export interface SimUpcomingTrip {
  serviceNo: string;
  bus_no: string;
  type: SimBusType;
  typeLabel: string;
  route_no: string;
  routeName: string;
  viaStops: string[];
  from: string;
  to: string;
  depart: string;
  arrive: string;
  running: false;
  statusLabel: 'not yet running';
  waitToDepartMin: number;
  boardingWaitMin: number;
  boardingTime: string;
  fromRoadKmApprox: number;
  toRoadKmApprox: number | null;
  destArrivalTime: string | null;
  trackingStatus: 'SIMULATED';
  simulated: true;
}

export interface SimSearchPayload {
  simulated: true;
  trackingStatus: 'SIMULATED';
  note: string;
  sampleDataNote: string;
  serverTime: SimServerTime;
  fromPlace: SimResolvedPlace;
  toPlace: SimResolvedPlace | null;
  maxCorridorKm: number;
  distanceNote: string;
  matches: SimSearchMatch[];
  upcoming: SimUpcomingTrip[];
}

export const SIM_TYPE_META: Record<
  SimBusType,
  { short: string; label: string; color: string; darkColor: string; bgSoft: string }
> = {
  J: {
    short: 'Janrath',
    label: 'Janrath (AC)',
    color: '#DB2777',
    darkColor: '#F472B6',
    bgSoft: 'rgba(219, 39, 119, 0.14)',
  },
  G: {
    short: 'Government',
    label: 'Government (UPSRTC)',
    color: '#15803D',
    darkColor: '#4ADE80',
    bgSoft: 'rgba(21, 128, 61, 0.14)',
  },
  P: {
    short: 'Private',
    label: 'Private',
    color: '#EA580C',
    darkColor: '#FB923C',
    bgSoft: 'rgba(234, 88, 12, 0.14)',
  },
};

export const SIM_DISCLAIMER = 'Simulated from sample timetable. Not a real bus position.';

async function simGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${API_BASE}/api/sim/kanpur${path}`, {
    signal,
    headers: { Accept: 'application/json' },
  });
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // Non-JSON error response
  }
  if (!res.ok) {
    const msg =
      body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `Request failed (HTTP ${res.status})`;
    throw new Error(msg);
  }
  return body as T;
}

export function fetchKanpurSimStops(signal?: AbortSignal): Promise<SimStopsPayload> {
  return simGet<SimStopsPayload>('/stops', signal);
}

export function fetchKanpurSimRoutes(signal?: AbortSignal): Promise<{
  simulated: true;
  note: string;
  routes: SimRouteSummary[];
  serverTime: SimServerTime;
}> {
  return simGet('/routes', signal);
}

export function fetchKanpurSimVehicles(
  params: { type?: string; route?: string; q?: string; reaching?: string } = {},
  signal?: AbortSignal
): Promise<SimVehiclesPayload> {
  const qs = new URLSearchParams();
  if (params.type) qs.set('type', params.type);
  if (params.route) qs.set('route', params.route);
  if (params.q) qs.set('q', params.q);
  if (params.reaching) qs.set('reaching', params.reaching);
  const query = qs.toString();
  return simGet<SimVehiclesPayload>(`/vehicles${query ? `?${query}` : ''}`, signal);
}

export function fetchKanpurSimBusDetail(busNo: string, signal?: AbortSignal): Promise<SimBusDetailPayload> {
  return simGet<SimBusDetailPayload>(`/buses/${encodeURIComponent(busNo)}`, signal);
}

export function searchKanpurSimBuses(
  params: {
    from?: string;
    to?: string;
    fromLat?: number;
    fromLng?: number;
    toLat?: number;
    toLng?: number;
  },
  signal?: AbortSignal
): Promise<SimSearchPayload> {
  const qs = new URLSearchParams();
  if (params.from) qs.set('from', params.from);
  if (params.to) qs.set('to', params.to);
  if (typeof params.fromLat === 'number' && typeof params.fromLng === 'number') {
    qs.set('fromLat', String(params.fromLat));
    qs.set('fromLng', String(params.fromLng));
  }
  if (typeof params.toLat === 'number' && typeof params.toLng === 'number') {
    qs.set('toLat', String(params.toLat));
    qs.set('toLng', String(params.toLng));
  }
  return simGet<SimSearchPayload>(`/search?${qs.toString()}`, signal);
}
