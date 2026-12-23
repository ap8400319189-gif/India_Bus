export const DATA_STATUS = {
  LIVE: 'LIVE',
  DELAYED: 'DELAYED',
  LIVE_FEED_REGISTERED: 'LIVE GPS FEED AVAILABLE',
  SCHEDULED: 'SCHEDULED GTFS',
  ROUTE_ONLY: 'ROUTE DATA ONLY',
  UNAVAILABLE: 'UNAVAILABLE',
  NO_DATA: 'NO PUBLIC DATA AVAILABLE',
} as const;

export type DataStatus = (typeof DATA_STATUS)[keyof typeof DATA_STATUS];
export type TrackingStatus = 'LIVE' | 'DELAYED' | 'SCHEDULED' | 'SIMULATED' | 'UNAVAILABLE';
export type VerificationStatus = 'VERIFIED' | 'UNVERIFIED' | 'DEMO';
export type LatLngTuple = [number, number];
export type TileLayerMode = 'auto' | 'osm' | 'positron' | 'dark';

export type NavTabId =
  | 'home'
  | 'live'
  | 'search'
  | 'plan'
  | 'routes'
  | 'nearby'
  | 'cities'
  | 'tracker'
  | 'about'
  | 'admin';

export interface CityRecord {
  id: string;
  name: string;
  state: string;
  operator: string;
  sourceUrl: string;
  datasetType: string;
  coverage: string;
  license: string;
  status: DataStatus;
  verificationStatus: VerificationStatus;
  lastVerifiedDate: string | null;
  lastSuccessfulImport: string | null;
  dataFreshness: string;
  isImportedDataset: boolean;
  center: LatLngTuple;
  zoom: number;
  hasLiveFeed?: boolean;
}

export interface LiveVehicleObservation {
  vehicleId: string;
  label?: string;
  licensePlate?: string;
  tripId?: string;
  routeId?: string;
  routeShortName?: string;
  routeLongName?: string;
  routeColor?: string;
  routeNumber?: string;
  operator?: string;
  origin?: string | null;
  destination?: string | null;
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
  feedTimestamp: number;
  freshnessSec: number;
  isStale: boolean;
  trackingStatus: TrackingStatus;
}

export interface GtfsAgency {
  agency_id: string;
  agency_name: string;
  agency_url: string;
  agency_timezone: string;
}

export interface GtfsStop {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
  cityId: string;
  location_type?: string;
  isDemo?: boolean;
}

export interface GtfsRoute {
  route_id: string;
  agency_id?: string;
  route_short_name: string;
  route_long_name: string;
  route_type: number;
  route_color: string;
  cityId: string;
  operator: string;
  status: DataStatus;
  verificationStatus: VerificationStatus;
  origin?: string | null;
  destination?: string | null;
  distanceKm?: number | null;
  durationMin?: number | null;
  shapeCoords?: LatLngTuple[];
}

export interface GtfsTrip {
  trip_id: string;
  route_id: string;
  service_id: string;
  trip_headsign?: string;
  direction_id?: 0 | 1;
  shape_id?: string;
}

export interface GtfsStopTime {
  trip_id: string;
  arrival_sec: number;
  departure_sec: number;
  stop_id: string;
  stop_sequence: number;
}

export interface GtfsCalendar {
  service_id: string;
  monday: boolean;
  tuesday: boolean;
  wednesday: boolean;
  thursday: boolean;
  friday: boolean;
  saturday: boolean;
  sunday: boolean;
  start_date: string;
  end_date: string;
}

export interface GtfsCalendarDate {
  service_id: string;
  date: string;
  exception_type: 1 | 2;
}

export interface GtfsTransfer {
  from_stop_id: string;
  to_stop_id: string;
  transfer_type: number;
  min_transfer_time?: number;
}

export interface GtfsFrequency {
  trip_id: string;
  start_sec: number;
  end_sec: number;
  headway_secs: number;
}

export interface GtfsDataset {
  agencies: GtfsAgency[];
  stops: GtfsStop[];
  routes: GtfsRoute[];
  trips: GtfsTrip[];
  stopTimes: GtfsStopTime[];
  calendars: GtfsCalendar[];
  calendarDates: GtfsCalendarDate[];
  shapes: Record<string, LatLngTuple[]>;
  transfers: GtfsTransfer[];
  frequencies: GtfsFrequency[];
}

export interface GtfsRowRejection {
  file: string;
  row: number;
  reason: string;
}

export interface GtfsImportPreview {
  dataset: GtfsDataset;
  rejections: GtfsRowRejection[];
  warnings: string[];
  summary: {
    agencies: number;
    stops: number;
    routes: number;
    trips: number;
    stopTimes: number;
    calendars: number;
    calendarDates: number;
    shapes: number;
    transfers: number;
    frequencies: number;
  };
  canCommit: boolean;
}

export interface RaptorBusLeg {
  type: 'BUS';
  route: GtfsRoute;
  trip: GtfsTrip;
  fromStop: GtfsStop;
  toStop: GtfsStop;
  stopIds: string[];
  departureSec: number;
  arrivalSec: number;
  departureTime: string;
  arrivalTime: string;
  durationMin: number;
}

export interface RaptorWalkLeg {
  type: 'WALK';
  fromStop: GtfsStop;
  toStop: GtfsStop;
  distanceMeters: number;
  durationSec: number;
  durationMin: number;
}

export type RaptorLeg = RaptorBusLeg | RaptorWalkLeg;

export interface RaptorJourney {
  id: string;
  transfers: number;
  departureSec: number;
  arrivalSec: number;
  departureTime: string;
  arrivalTime: string;
  totalDurationMin: number;
  waitMin: number;
  walkMeters: number;
  crossesMidnight: boolean;
  legs: RaptorLeg[];
}

export interface ImportLogEntry {
  id: string;
  time: string;
  source: string;
  status: 'SUCCESS' | 'ERROR';
  message: string;
}

export interface UserLocation {
  lat: number;
  lng: number;
  label: string;
}

export interface LiveMapFocus {
  center: LatLngTuple;
  zoom: number;
  cityId: string;
}

export interface PlanPreset {
  fromId: string;
  toId: string;
}

export interface TrackerTarget {
  routeId: string;
  feedId?: string;
}
