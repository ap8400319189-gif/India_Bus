export const SIMULATED_TRACKING_STATUS = 'SIMULATED' as const;

export const SIMULATED_DISCLAIMER =
  'Simulated from sample timetable. Not a real bus position.';

export const MAJOR_CITIES = [
  'Agra',
  'Aligarh',
  'Ayodhya',
  'Bareilly',
  'Ghaziabad',
  'Gorakhpur',
  'Jhansi',
  'Kanpur',
  'Lucknow',
  'Mathura',
  'Meerut',
  'Mirzapur',
  'Noida',
  'Prayagraj',
  'Shahjahanpur',
  'Varanasi',
] as const;

export const MAJOR_CITY_SET: ReadonlySet<string> = new Set(MAJOR_CITIES);

export type SimBusType = 'J' | 'G' | 'P';

export interface RawSimStop {
  name: string;
  lat: number;
  lon: number;
  base_offset_min: number;
}

export interface RawSimRoute {
  route_no: string;
  name: string;
  stops: RawSimStop[];
}

export interface RawSimBus {
  bus_no: string;
  type: SimBusType;
  route_no: string;
  direction: 0 | 1;
  from: string;
  to: string;
  depart: string;
  depart_min: number;
  duration_min: number;
  arrive: string;
}

export interface RawSimDataset {
  note: string;
  factors: Record<SimBusType, number>;
  types: Record<SimBusType, string>;
  routes: RawSimRoute[];
  buses: RawSimBus[];
}

export interface SimDirectionalStop {
  name: string;
  lat: number;
  lon: number;
  baseOffsetMin: number;
  offsetMin: number;
  cumDistKm: number;
  isMajorCity: boolean;
}

export interface SimRoute {
  route_no: string;
  name: string;
  stops: RawSimStop[];
  totalBaseMin: number;
  viaStops: string[];
  isThroughHub: boolean;
  forwardTrips: number;
  returnTrips: number;
  totalTrips: number;
}

export interface SimDataset {
  providerId: string;
  label: string;
  hubCity: string;
  note: string;
  disclaimer: string;
  factors: Record<SimBusType, number>;
  types: Record<SimBusType, string>;
  routes: SimRoute[];
  routeMap: Map<string, SimRoute>;
  buses: RawSimBus[];
  busMap: Map<string, RawSimBus>;
  knownStops: Array<{ name: string; lat: number; lon: number; isMajorCity: boolean }>;
  stopMap: Map<string, { name: string; lat: number; lon: number; isMajorCity: boolean }>;
}

export interface SimServerTime {
  iso: string;
  ist: string;
  minutesOfDay: number;
  timezone: 'Asia/Kolkata';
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
  trackingStatus: typeof SIMULATED_TRACKING_STATUS;
  simulated: true;
  disclaimer: string;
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
  trackingStatus: typeof SIMULATED_TRACKING_STATUS;
  simulated: true;
  disclaimer: string;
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
  trackingStatus: typeof SIMULATED_TRACKING_STATUS;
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
  trackingStatus: typeof SIMULATED_TRACKING_STATUS;
  simulated: true;
}

export interface SimSearchResult {
  fromPlace: SimResolvedPlace;
  toPlace: SimResolvedPlace | null;
  maxCorridorKm: number;
  distanceNote: string;
  matches: SimSearchMatch[];
  upcoming: SimUpcomingTrip[];
  simulated: true;
  trackingStatus: typeof SIMULATED_TRACKING_STATUS;
  note: string;
  sampleDataNote: string;
  serverTime: SimServerTime;
}

export interface SimVehicleFilter {
  type?: string;
  route?: string;
  q?: string;
  reaching?: string;
}

/**
 * Provider boundary so a future official timetable or authorised GPS feed can
 * replace the Kanpur sample JSON without rewriting the HTTP API or React UI.
 */
export interface TimetableSimProvider {
  readonly id: string;
  readonly label: string;
  readonly isSampleData: boolean;
  getDataset(): SimDataset;
}
