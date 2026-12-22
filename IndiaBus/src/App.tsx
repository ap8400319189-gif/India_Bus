import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Bus,
  MapPin,
  Navigation,
  Search,
  ArrowLeftRight,
  Clock,
  Layers,
  LocateFixed,
  RotateCcw,
  Plus,
  Minus,
  ShieldCheck,
  Building2,
  Settings,
  ChevronRight,
  ArrowLeft,
  AlertTriangle,
  ExternalLink,
  Upload,
  RefreshCw,
  Menu,
  X,
  Activity,
  Radio,
  Calendar,
  Footprints,
  Lock,
  CheckCircle2,
} from 'lucide-react';
import { fetchLiveBuses } from './services/transitApi';

/* ============================================================================
 * 0. TYPESCRIPT INTERFACES & LEAFLET GLOBAL TYPES
 * ============================================================================ */

const DATA_STATUS = {
  LIVE_FEED_REGISTERED: 'LIVE GPS FEED REGISTERED (BACKEND REQUIRED)',
  SCHEDULED: 'SCHEDULED GTFS AVAILABLE',
  ROUTE_ONLY: 'ROUTE DATA ONLY',
  NO_DATA: 'NO PUBLIC DATA AVAILABLE',
} as const;

type DataStatus = (typeof DATA_STATUS)[keyof typeof DATA_STATUS];
type VerificationStatus = 'VERIFIED' | 'UNVERIFIED' | 'DEMO';
type LatLngTuple = [number, number];
type TileLayerMode = 'osm' | 'positron';
type NavTabId =
  | 'home'
  | 'live'
  | 'plan'
  | 'routes'
  | 'nearby'
  | 'cities'
  | 'tracker'
  | 'about'
  | 'admin';

interface CityRecord {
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
}

interface LiveVehicleObservation {
  vehicleId: string;
  tripId?: string;
  routeId?: string;
  routeNumber?: string;
  lat: number;
  lng: number;
  speedMps?: number;
  sourceTimestamp: number;
  feedTimestamp: number;
  freshnessSec: number;
  isStale: boolean;
}

interface GtfsAgency {
  agency_id: string;
  agency_name: string;
  agency_url: string;
  agency_timezone: string;
}

interface GtfsStop {
  stop_id: string;
  stop_name: string;
  stop_lat: number;
  stop_lon: number;
  cityId: string;
  location_type?: string;
  isDemo?: boolean;
}

interface GtfsRoute {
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
}

interface GtfsTrip {
  trip_id: string;
  route_id: string;
  service_id: string;
  trip_headsign?: string;
  direction_id?: 0 | 1;
  shape_id?: string;
}

interface GtfsStopTime {
  trip_id: string;
  arrival_sec: number;
  departure_sec: number;
  stop_id: string;
  stop_sequence: number;
}

interface GtfsCalendar {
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

interface GtfsCalendarDate {
  service_id: string;
  date: string;
  exception_type: 1 | 2;
}

interface GtfsTransfer {
  from_stop_id: string;
  to_stop_id: string;
  transfer_type: number;
  min_transfer_time?: number;
}

interface GtfsFrequency {
  trip_id: string;
  start_sec: number;
  end_sec: number;
  headway_secs: number;
}

interface GtfsDataset {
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

interface GtfsRowRejection {
  file: string;
  row: number;
  reason: string;
}

interface GtfsImportPreview {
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

interface RaptorBusLeg {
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

interface RaptorWalkLeg {
  type: 'WALK';
  fromStop: GtfsStop;
  toStop: GtfsStop;
  distanceMeters: number;
  durationSec: number;
  durationMin: number;
}

type RaptorLeg = RaptorBusLeg | RaptorWalkLeg;

interface RaptorJourney {
  id: string;
  transfers: number;
  departureSec: number;
  arrivalSec: number;
  departureTime: string;
  arrivalTime: string;
  totalDurationMin: number;
  walkMeters: number;
  crossesMidnight: boolean;
  legs: RaptorLeg[];
}

interface ImportLogEntry {
  id: string;
  time: string;
  source: string;
  status: 'SUCCESS' | 'ERROR';
  message: string;
}

interface UserLocation {
  lat: number;
  lng: number;
  label: string;
}

interface LiveMapFocus {
  center: LatLngTuple;
  zoom: number;
  cityId: string;
}

interface PlanPreset {
  fromId: string;
  toId: string;
}

interface LeafletLayer {
  addTo(target: LeafletMap | LeafletLayerGroup): this;
  bindPopup(content: string | HTMLElement): this;
  on(event: string, handler: () => void): this;
}

interface LeafletTileLayer extends LeafletLayer {}

interface LeafletLayerGroup {
  addTo(map: LeafletMap): this;
  clearLayers(): this;
}

interface LeafletMap {
  remove(): void;
  removeLayer(layer: LeafletLayer): this;
  setView(center: LatLngTuple, zoom: number, options?: { animate?: boolean }): this;
  fitBounds(bounds: LatLngTuple[], options?: { padding?: [number, number] }): this;
  invalidateSize(options?: boolean | { pan?: boolean; animate?: boolean }): this;
  zoomIn(): this;
  zoomOut(): this;
}

interface LeafletNamespace {
  map(
    container: HTMLElement,
    options?: {
      center?: LatLngTuple;
      zoom?: number;
      zoomControl?: boolean;
      attributionControl?: boolean;
    }
  ): LeafletMap;
  layerGroup(): LeafletLayerGroup;
  tileLayer(
    urlTemplate: string,
    options?: { attribution?: string; maxZoom?: number }
  ): LeafletTileLayer;
  polyline(
    latlngs: LatLngTuple[],
    options?: {
      color?: string;
      weight?: number;
      opacity?: number;
      lineJoin?: string;
      dashArray?: string;
    }
  ): LeafletLayer;
  circleMarker(
    latlng: LatLngTuple,
    options?: {
      radius?: number;
      color?: string;
      weight?: number;
      fillColor?: string;
      fillOpacity?: number;
    }
  ): LeafletLayer;
  circle(
    latlng: LatLngTuple,
    options?: {
      radius: number;
      color?: string;
      weight?: number;
      fillColor?: string;
      fillOpacity?: number;
      dashArray?: string;
    }
  ): LeafletLayer;
  divIcon(options: {
    className?: string;
    html: string;
    iconSize?: [number, number];
    iconAnchor?: [number, number];
  }): unknown;
  marker(latlng: LatLngTuple, options?: { icon?: unknown }): LeafletLayer;
}

declare global {
  interface Window {
    L?: LeafletNamespace;
  }
}

/* ============================================================================
 * 1. SECURITY & SAFE DOM POPUP UTILITIES
 * ============================================================================ */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHttpUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function createRoutePopupElement(rt: GtfsRoute, stopCount: number): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.minWidth = '165px';

  const title = document.createElement('div');
  title.style.fontWeight = '800';
  title.style.fontSize = '13px';
  title.style.color = '#303846';
  title.textContent = `${rt.route_short_name} • ${rt.route_long_name}`;

  const op = document.createElement('div');
  op.style.fontSize = '11px';
  op.style.color = '#7C8796';
  op.style.marginTop = '2px';
  op.textContent = rt.operator;

  const meta = document.createElement('div');
  meta.style.fontSize = '11px';
  meta.style.marginTop = '4px';
  meta.style.fontFamily = "'JetBrains Mono', monospace";
  meta.textContent = `${stopCount} stops • ${rt.verificationStatus}`;

  wrap.append(title, op, meta);
  return wrap;
}

function createStopPopupElement(st: GtfsStop, subtitle?: string): HTMLElement {
  const wrap = document.createElement('div');
  wrap.style.minWidth = '155px';

  const title = document.createElement('div');
  title.style.fontWeight = '700';
  title.style.fontSize = '13px';
  title.style.color = '#303846';
  title.textContent = st.stop_name;

  const sub = document.createElement('div');
  sub.style.fontSize = '11px';
  sub.style.color = '#7C8796';
  sub.style.marginTop = '2px';
  sub.textContent = subtitle || (st.isDemo ? 'Demo Stop' : 'GTFS Stop');

  const coords = document.createElement('div');
  coords.style.fontSize = '10px';
  coords.style.color = '#7C8796';
  coords.style.fontFamily = "'JetBrains Mono', monospace";
  coords.style.marginTop = '4px';
  coords.textContent = `${st.stop_lat.toFixed(4)}, ${st.stop_lon.toFixed(4)}`;

  wrap.append(title, sub, coords);
  return wrap;
}

/* ============================================================================
 * 2. NEUMORPHIC STYLES & LEAFLET CDN LOADER
 * ============================================================================ */

const NEUMORPHIC_STYLES = `
  @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap');

  :root {
    --bg-base: #E8ECF1;
    --surface: #E8ECF1;
    --text-primary: #303846;
    --text-secondary: #7C8796;
    --accent: #4776E6;
    --success: #32A879;
    --warning: #D99B43;
    --danger: #D85B66;
  }

  * { box-sizing: border-box; }

  body, html {
    margin: 0;
    padding: 0;
    background-color: var(--bg-base);
    color: var(--text-primary);
    font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, sans-serif;
    -webkit-font-smoothing: antialiased;
  }

  .font-mono-num {
    font-family: 'JetBrains Mono', monospace;
    font-variant-numeric: tabular-nums;
  }

  button:focus-visible,
  a:focus-visible,
  input:focus-visible,
  select:focus-visible,
  textarea:focus-visible,
  [role="button"]:focus-visible {
    outline: 2px solid #4776E6;
    outline-offset: 2px;
  }

  .neu-raised {
    background: #E8ECF1;
    box-shadow: 7px 7px 15px #c5c9ce, -7px -7px 15px #ffffff;
    border-radius: 20px;
  }
  .neu-raised-sm {
    background: #E8ECF1;
    box-shadow: 4px 4px 8px #c5c9ce, -4px -4px 8px #ffffff;
    border-radius: 14px;
  }
  .neu-raised-xs {
    background: #E8ECF1;
    box-shadow: 3px 3px 6px #c5c9ce, -3px -3px 6px #ffffff;
    border-radius: 10px;
  }
  .neu-inset {
    background: #E8ECF1;
    box-shadow: inset 5px 5px 10px #c5c9ce, inset -5px -5px 10px #ffffff;
    border-radius: 16px;
  }
  .neu-inset-sm {
    background: #E8ECF1;
    box-shadow: inset 3px 3px 6px #c5c9ce, inset -3px -3px 6px #ffffff;
    border-radius: 12px;
  }
  .neu-btn {
    background: #E8ECF1;
    box-shadow: 5px 5px 10px #c5c9ce, -5px -5px 10px #ffffff;
    border-radius: 14px;
    color: #303846;
    transition: all 0.18s cubic-bezier(0.4, 0, 0.2, 1);
    cursor: pointer;
    border: none;
  }
  .neu-btn:hover:not(:disabled) {
    box-shadow: 6px 6px 12px #c1c5ca, -6px -6px 12px #ffffff;
    transform: translateY(-1px);
  }
  .neu-btn:active:not(:disabled) {
    box-shadow: inset 4px 4px 8px #c5c9ce, inset -4px -4px 8px #ffffff;
    transform: translateY(0px);
  }
  .neu-btn:disabled { opacity: 0.55; cursor: not-allowed; }

  .neu-btn-primary {
    background: #E8ECF1;
    box-shadow: 5px 5px 10px #c5c9ce, -5px -5px 10px #ffffff;
    border-radius: 14px;
    color: #4776E6;
    font-weight: 700;
    transition: all 0.18s cubic-bezier(0.4, 0, 0.2, 1);
    cursor: pointer;
    border: none;
  }
  .neu-btn-primary:hover:not(:disabled) {
    box-shadow: 6px 6px 14px #bec3c9, -6px -6px 14px #ffffff;
    color: #3662d1;
    transform: translateY(-1px);
  }
  .neu-btn-primary:active:not(:disabled) {
    box-shadow: inset 4px 4px 8px #c5c9ce, inset -4px -4px 8px #ffffff;
    transform: translateY(0px);
  }
  .neu-btn-primary:disabled { opacity: 0.55; cursor: not-allowed; }

  .neu-btn-circle {
    background: #E8ECF1;
    box-shadow: 4px 4px 9px #c5c9ce, -4px -4px 9px #ffffff;
    border-radius: 9999px;
    transition: all 0.18s ease;
    cursor: pointer;
    border: none;
  }
  .neu-btn-circle:hover:not(:disabled) {
    box-shadow: 5px 5px 11px #c0c4c9, -5px -5px 11px #ffffff;
    transform: translateY(-1px);
  }
  .neu-btn-circle:active:not(:disabled) {
    box-shadow: inset 3px 3px 6px #c5c9ce, inset -3px -3px 6px #ffffff;
    transform: translateY(0px);
  }

  .neu-tab-active {
    background: #E8ECF1;
    box-shadow: inset 4px 4px 8px #c5c9ce, inset -4px -4px 8px #ffffff;
    color: #4776E6;
    font-weight: 700;
    border-radius: 12px;
  }

  .neu-input {
    background: #E8ECF1;
    box-shadow: inset 4px 4px 8px #c5c9ce, inset -4px -4px 8px #ffffff;
    border-radius: 14px;
    border: none;
    color: #303846;
    transition: box-shadow 0.2s ease;
  }
  .neu-input:focus {
    box-shadow: inset 5px 5px 10px #bcc1c7, inset -5px -5px 10px #ffffff;
  }
  .neu-input::placeholder { color: #7C8796; }

  .leaflet-container {
    background: #dfe4ea !important;
    font-family: 'Plus Jakarta Sans', sans-serif !important;
    z-index: 1 !important;
  }
  .leaflet-popup-content-wrapper {
    background: #E8ECF1 !important;
    color: #303846 !important;
    border-radius: 16px !important;
    box-shadow: 6px 6px 14px rgba(155, 162, 172, 0.55), -4px -4px 10px rgba(255, 255, 255, 0.85) !important;
    padding: 4px !important;
  }
  .leaflet-popup-tip { background: #E8ECF1 !important; }
  .leaflet-control-attribution {
    background: rgba(232, 236, 241, 0.88) !important;
    color: #7C8796 !important;
    font-size: 10px !important;
    border-top-left-radius: 10px;
    padding: 2px 8px !important;
  }
`;

function useLeaflet(): { loaded: boolean; error: string | null; retry: () => void } {
  const [loaded, setLoaded] = useState<boolean>(
    () => typeof window !== 'undefined' && Boolean(window.L)
  );
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<number>(0);

  const retry = useCallback(() => {
    const existingScript = document.getElementById('leaflet-js-cdn');
    if (existingScript) existingScript.remove();
    setError(null);
    setLoaded(false);
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.L) {
      setLoaded(true);
      setError(null);
      return;
    }

    let cancelled = false;
    if (!document.getElementById('leaflet-css-cdn')) {
      const link = document.createElement('link');
      link.id = 'leaflet-css-cdn';
      link.rel = 'stylesheet';
      link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(link);
    }

    const timeoutId = window.setTimeout(() => {
      if (!cancelled && !window.L) {
        setError('Timed out while loading Leaflet map library from CDN.');
      }
    }, 12000);

    let script = document.getElementById('leaflet-js-cdn') as HTMLScriptElement | null;
    const handleLoad = () => {
      if (cancelled) return;
      window.clearTimeout(timeoutId);
      if (window.L) {
        setLoaded(true);
        setError(null);
      } else {
        setError('Leaflet script loaded but window.L was not initialized.');
      }
    };
    const handleError = () => {
      if (cancelled) return;
      window.clearTimeout(timeoutId);
      setError('Failed to load Leaflet map library. Check your network connection and retry.');
    };

    if (!script) {
      script = document.createElement('script');
      script.id = 'leaflet-js-cdn';
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.async = true;
      script.addEventListener('load', handleLoad);
      script.addEventListener('error', handleError);
      document.head.appendChild(script);
    } else {
      script.addEventListener('load', handleLoad);
      script.addEventListener('error', handleError);
    }

    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
      if (script) {
        script.removeEventListener('load', handleLoad);
        script.removeEventListener('error', handleError);
      }
    };
  }, [attempt]);

  return { loaded, error, retry };
}

/* ============================================================================
 * 3. GTFS CSV / ZIP PARSER & VALIDATOR (ZERO FABRICATED DEFAULTS)
 * ============================================================================ */

function parseCsvRecords(csvText: string): Record<string, string>[] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentField = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField !== '' || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((c) => c !== '')) rows.push(currentRow);
  }

  if (rows.length < 2) return [];
  const headers = rows[0];
  return rows.slice(1).map((cols) => {
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = cols[idx] ?? '';
    });
    return rec;
  });
}

function parseGtfsTimeToSec(raw: string): number | null {
  const m = /^(\d{1,3}):([0-5]\d):([0-5]\d)$/.exec(raw.trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

async function extractGtfsZip(file: File): Promise<Record<string, string>> {
  const buf = await file.arrayBuffer();
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const decoder = new TextDecoder('utf-8');
  const files: Record<string, string> = {};

  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('Not a valid ZIP archive.');
  let entry = view.getUint32(eocd + 16, true);
  for (let n = view.getUint16(eocd + 10, true); n > 0; n--) {
    const compression = view.getUint16(entry + 10, true);
    const size = view.getUint32(entry + 20, true);
    const nameLen = view.getUint16(entry + 28, true);
    const local = view.getUint32(entry + 42, true);
    const name = decoder.decode(bytes.subarray(entry + 46, entry + 46 + nameLen)).split('/').pop() || '';
    entry += 46 + nameLen + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true);
    if (!name.endsWith('.txt') || size === 0) continue;
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.slice(start, start + size);
    if (compression === 0) files[name] = decoder.decode(data);
    else if (compression === 8 && typeof DecompressionStream !== 'undefined') {
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      files[name] = await new Response(stream).text();
    } else throw new Error(`Unsupported compression in ${name}.`);
  }

  return files;
}

function mergeCityDataset(old: GtfsDataset, next: GtfsDataset, cityId: string): GtfsDataset {
  const id = (v: string) => `${cityId}:${v}`;
  const oldRoutes = new Set(old.routes.filter((x) => x.cityId === cityId).map((x) => x.route_id));
  const oldTripList = old.trips.filter((x) => oldRoutes.has(x.route_id));
  const oldTrips = new Set(oldTripList.map((x) => x.trip_id));
  const oldStops = new Set(old.stops.filter((x) => x.cityId === cityId).map((x) => x.stop_id));
  const oldServices = new Set(oldTripList.map((x) => x.service_id));
  const oldAgencies = new Set(old.routes.filter((x) => x.cityId === cityId).map((x) => x.agency_id));
  const shapes = Object.fromEntries(Object.entries(old.shapes).filter(([k]) => !k.startsWith(`${cityId}:`)));
  Object.entries(next.shapes).forEach(([k, v]) => (shapes[id(k)] = v));
  return {
    agencies: [...old.agencies.filter((x) => !oldAgencies.has(x.agency_id)), ...next.agencies.map((x) => ({ ...x, agency_id: id(x.agency_id) }))],
    stops: [...old.stops.filter((x) => !oldStops.has(x.stop_id)), ...next.stops.map((x) => ({ ...x, stop_id: id(x.stop_id) }))],
    routes: [...old.routes.filter((x) => !oldRoutes.has(x.route_id)), ...next.routes.map((x) => ({ ...x, route_id: id(x.route_id), agency_id: x.agency_id && id(x.agency_id) }))],
    trips: [...old.trips.filter((x) => !oldTrips.has(x.trip_id)), ...next.trips.map((x) => ({ ...x, trip_id: id(x.trip_id), route_id: id(x.route_id), service_id: id(x.service_id), shape_id: x.shape_id && id(x.shape_id) }))],
    shapes,
    stopTimes: old.stopTimes.filter((x) => !oldTrips.has(x.trip_id)).concat(next.stopTimes.map((x) => ({ ...x, trip_id: id(x.trip_id), stop_id: id(x.stop_id) }))),
    calendars: [...old.calendars.filter((x) => !oldServices.has(x.service_id)), ...next.calendars.map((x) => ({ ...x, service_id: id(x.service_id) }))],
    calendarDates: [...old.calendarDates.filter((x) => !oldServices.has(x.service_id)), ...next.calendarDates.map((x) => ({ ...x, service_id: id(x.service_id) }))],
    transfers: [...old.transfers.filter((x) => !oldStops.has(x.from_stop_id)), ...next.transfers.map((x) => ({ ...x, from_stop_id: id(x.from_stop_id), to_stop_id: id(x.to_stop_id) }))],
    frequencies: [...old.frequencies.filter((x) => !oldTrips.has(x.trip_id)), ...next.frequencies.map((x) => ({ ...x, trip_id: id(x.trip_id) }))],
  };
}

function parseAndValidateGtfs(
  files: Record<string, string>,
  cityId: string,
  defaultOperator: string
): GtfsImportPreview {
  const rejections: GtfsRowRejection[] = [];
  const warnings: string[] = [];

  for (const rf of ['stops.txt', 'routes.txt', 'trips.txt', 'stop_times.txt']) {
    if (!files[rf]?.trim()) {
      rejections.push({ file: rf, row: 0, reason: `Missing required GTFS file: ${rf}` });
    }
  }

  const agencies: GtfsAgency[] = [];
  const agencyMap = new Map<string, GtfsAgency>();
  if (files['agency.txt']) {
    parseCsvRecords(files['agency.txt']).forEach((r, idx) => {
      if (!r.agency_name || !r.agency_url || !r.agency_timezone) {
        rejections.push({ file: 'agency.txt', row: idx + 2, reason: 'Missing required agency columns' });
        return;
      }
      const id = r.agency_id || 'default';
      if (agencyMap.has(id)) {
        rejections.push({ file: 'agency.txt', row: idx + 2, reason: `Duplicate agency_id: ${id}` });
        return;
      }
      const agency: GtfsAgency = {
        agency_id: id,
        agency_name: r.agency_name,
        agency_url: r.agency_url,
        agency_timezone: r.agency_timezone,
      };
      agencyMap.set(id, agency);
      agencies.push(agency);
    });
  }

  const stops: GtfsStop[] = [];
  const stopIds = new Set<string>();
  if (files['stops.txt']) {
    parseCsvRecords(files['stops.txt']).forEach((r, idx) => {
      const lat = r.stop_lat ? Number(r.stop_lat) : NaN;
      const lon = r.stop_lon ? Number(r.stop_lon) : NaN;
      if (!r.stop_id || !r.stop_name) {
        rejections.push({ file: 'stops.txt', row: idx + 2, reason: 'Missing stop_id or stop_name' });
        return;
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        rejections.push({ file: 'stops.txt', row: idx + 2, reason: `Invalid coordinates (${r.stop_lat}, ${r.stop_lon})` });
        return;
      }
      if (stopIds.has(r.stop_id)) {
        rejections.push({ file: 'stops.txt', row: idx + 2, reason: `Duplicate stop_id: ${r.stop_id}` });
        return;
      }
      stopIds.add(r.stop_id);
      stops.push({
        stop_id: r.stop_id,
        stop_name: r.stop_name,
        stop_lat: lat,
        stop_lon: lon,
        cityId,
        location_type: r.location_type || undefined,
      });
    });
  }

  const routes: GtfsRoute[] = [];
  const routeIds = new Set<string>();
  if (files['routes.txt']) {
    parseCsvRecords(files['routes.txt']).forEach((r, idx) => {
      if (!r.route_id || (!r.route_short_name && !r.route_long_name)) {
        rejections.push({ file: 'routes.txt', row: idx + 2, reason: 'Missing route_id or route name' });
        return;
      }
      if (routeIds.has(r.route_id)) {
        rejections.push({ file: 'routes.txt', row: idx + 2, reason: `Duplicate route_id: ${r.route_id}` });
        return;
      }
      routeIds.add(r.route_id);
      const agencyName = r.agency_id ? agencyMap.get(r.agency_id)?.agency_name : undefined;
      routes.push({
        route_id: r.route_id,
        agency_id: r.agency_id || undefined,
        route_short_name: r.route_short_name || r.route_long_name,
        route_long_name: r.route_long_name || r.route_short_name,
        route_type: Number(r.route_type || 3),
        route_color: r.route_color ? `#${r.route_color.replace(/^#/, '')}` : '#4776E6',
        cityId,
        operator: agencyName || defaultOperator,
        status: DATA_STATUS.SCHEDULED,
        verificationStatus: 'UNVERIFIED',
      });
    });
  }

  const calendars: GtfsCalendar[] = [];
  const serviceIds = new Set<string>();
  if (files['calendar.txt']) {
    parseCsvRecords(files['calendar.txt']).forEach((r, idx) => {
      if (!r.service_id || !/^\d{8}$/.test(r.start_date || '') || !/^\d{8}$/.test(r.end_date || '')) {
        rejections.push({ file: 'calendar.txt', row: idx + 2, reason: 'Invalid service_id or date (YYYYMMDD)' });
        return;
      }
      if (serviceIds.has(r.service_id)) {
        rejections.push({ file: 'calendar.txt', row: idx + 2, reason: `Duplicate service_id: ${r.service_id}` });
        return;
      }
      serviceIds.add(r.service_id);
      calendars.push({
        service_id: r.service_id,
        monday: r.monday === '1',
        tuesday: r.tuesday === '1',
        wednesday: r.wednesday === '1',
        thursday: r.thursday === '1',
        friday: r.friday === '1',
        saturday: r.saturday === '1',
        sunday: r.sunday === '1',
        start_date: r.start_date,
        end_date: r.end_date,
      });
    });
  }

  const calendarDates: GtfsCalendarDate[] = [];
  if (files['calendar_dates.txt']) {
    parseCsvRecords(files['calendar_dates.txt']).forEach((r, idx) => {
      const ex = Number(r.exception_type);
      if (!r.service_id || !/^\d{8}$/.test(r.date || '') || (ex !== 1 && ex !== 2)) {
        rejections.push({ file: 'calendar_dates.txt', row: idx + 2, reason: 'Invalid calendar_dates row' });
        return;
      }
      serviceIds.add(r.service_id);
      calendarDates.push({ service_id: r.service_id, date: r.date, exception_type: ex as 1 | 2 });
    });
  }

  if (serviceIds.size === 0) {
    warnings.push('No valid service calendars found in calendar.txt or calendar_dates.txt.');
  }

  const trips: GtfsTrip[] = [];
  const tripIds = new Set<string>();
  if (files['trips.txt']) {
    parseCsvRecords(files['trips.txt']).forEach((r, idx) => {
      if (!r.trip_id || !r.route_id || !r.service_id) {
        rejections.push({ file: 'trips.txt', row: idx + 2, reason: 'Missing trip_id, route_id, or service_id' });
        return;
      }
      if (!routeIds.has(r.route_id)) {
        rejections.push({ file: 'trips.txt', row: idx + 2, reason: `Foreign key error: route_id "${r.route_id}" not found` });
        return;
      }
      if (serviceIds.size > 0 && !serviceIds.has(r.service_id)) {
        rejections.push({ file: 'trips.txt', row: idx + 2, reason: `Foreign key error: service_id "${r.service_id}" not found` });
        return;
      }
      if (tripIds.has(r.trip_id)) {
        rejections.push({ file: 'trips.txt', row: idx + 2, reason: `Duplicate trip_id: ${r.trip_id}` });
        return;
      }
      tripIds.add(r.trip_id);
      trips.push({
        trip_id: r.trip_id,
        route_id: r.route_id,
        service_id: r.service_id,
        trip_headsign: r.trip_headsign || undefined,
        direction_id: r.direction_id === '0' ? 0 : r.direction_id === '1' ? 1 : undefined,
        shape_id: r.shape_id || undefined,
      });
    });
  }

  const rawStopTimesByTrip = new Map<string, (GtfsStopTime & { _row: number })[]>();
  if (files['stop_times.txt']) {
    parseCsvRecords(files['stop_times.txt']).forEach((r, idx) => {
      const arrRaw = r.arrival_time || r.departure_time || '';
      const depRaw = r.departure_time || r.arrival_time || '';
      const arrSec = arrRaw ? parseGtfsTimeToSec(arrRaw) : NaN;
      const depSec = depRaw ? parseGtfsTimeToSec(depRaw) : NaN;
      const seq = Number(r.stop_sequence);

      if (!r.trip_id || !r.stop_id || arrSec === null || depSec === null || !Number.isInteger(seq) || seq < 0) {
        rejections.push({ file: 'stop_times.txt', row: idx + 2, reason: 'Invalid trip_id, stop_id, time, or stop_sequence' });
        return;
      }
      if (!tripIds.has(r.trip_id)) {
        rejections.push({ file: 'stop_times.txt', row: idx + 2, reason: `Foreign key error: trip_id "${r.trip_id}" not found` });
        return;
      }
      if (!stopIds.has(r.stop_id)) {
        rejections.push({ file: 'stop_times.txt', row: idx + 2, reason: `Foreign key error: stop_id "${r.stop_id}" not found` });
        return;
      }
      if (depSec < arrSec) {
        rejections.push({ file: 'stop_times.txt', row: idx + 2, reason: 'departure_time is earlier than arrival_time' });
        return;
      }

      const list = rawStopTimesByTrip.get(r.trip_id) || [];
      list.push({
        trip_id: r.trip_id,
        stop_id: r.stop_id,
        arrival_sec: arrSec,
        departure_sec: depSec,
        stop_sequence: seq,
        _row: idx + 2,
      });
      rawStopTimesByTrip.set(r.trip_id, list);
    });
  }

  const stopTimes: GtfsStopTime[] = [];
  rawStopTimesByTrip.forEach((list, tid) => {
    list.sort((a, b) => a.stop_sequence - b.stop_sequence);
    let validTrip = true;
    let prev = -1;
    list.forEach((st, i) => {
      if (Number.isNaN(st.arrival_sec)) return;
      for (let j = prev + 1; prev >= 0 && j < i; j++) {
        const t = Math.round(list[prev].departure_sec + ((st.arrival_sec - list[prev].departure_sec) * (j - prev)) / (i - prev));
        list[j].arrival_sec = list[j].departure_sec = t;
      }
      prev = i;
    });
    if (list.some((st) => Number.isNaN(st.arrival_sec))) {
      rejections.push({ file: 'stop_times.txt', row: list[0]._row, reason: `Trip "${tid}" lacks a time at its first or last stop` });
      return;
    }
    for (let i = 1; i < list.length; i++) {
      if (list[i].stop_sequence === list[i - 1].stop_sequence) {
        rejections.push({
          file: 'stop_times.txt',
          row: list[i]._row,
          reason: `Duplicate stop_sequence ${list[i].stop_sequence} in trip "${tid}"`,
        });
        validTrip = false;
      } else if (list[i].arrival_sec < list[i - 1].departure_sec) {
        rejections.push({
          file: 'stop_times.txt',
          row: list[i]._row,
          reason: `Non-monotonic timetable in trip "${tid}" at stop_sequence ${list[i].stop_sequence}`,
        });
        validTrip = false;
      }
    }
    if (validTrip) {
      list.forEach(({ _row: _, ...st }) => stopTimes.push(st));
    }
  });

  const shapePointsMap = new Map<string, { lat: number; lng: number; seq: number }[]>();
  if (files['shapes.txt']) {
    parseCsvRecords(files['shapes.txt']).forEach((r, idx) => {
      const lat = Number(r.shape_pt_lat);
      const lng = Number(r.shape_pt_lon);
      const seq = Number(r.shape_pt_sequence);
      if (!r.shape_id || !Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isInteger(seq)) {
        rejections.push({ file: 'shapes.txt', row: idx + 2, reason: 'Invalid shape point' });
        return;
      }
      const pts = shapePointsMap.get(r.shape_id) || [];
      pts.push({ lat, lng, seq });
      shapePointsMap.set(r.shape_id, pts);
    });
  }
  const shapes: Record<string, LatLngTuple[]> = {};
  shapePointsMap.forEach((pts, sid) => {
    pts.sort((a, b) => a.seq - b.seq);
    shapes[sid] = pts.map((p) => [p.lat, p.lng]);
  });

  const transfers: GtfsTransfer[] = [];
  if (files['transfers.txt']) {
    parseCsvRecords(files['transfers.txt']).forEach((r, idx) => {
      if (!stopIds.has(r.from_stop_id) || !stopIds.has(r.to_stop_id)) {
        rejections.push({ file: 'transfers.txt', row: idx + 2, reason: 'Unknown stop_id in transfers.txt' });
        return;
      }
      transfers.push({
        from_stop_id: r.from_stop_id,
        to_stop_id: r.to_stop_id,
        transfer_type: Number(r.transfer_type || 0),
        min_transfer_time: r.min_transfer_time ? Number(r.min_transfer_time) : undefined,
      });
    });
  }

  const frequencies: GtfsFrequency[] = [];
  if (files['frequencies.txt']) {
    parseCsvRecords(files['frequencies.txt']).forEach((r, idx) => {
      const startSec = parseGtfsTimeToSec(r.start_time || '');
      const endSec = parseGtfsTimeToSec(r.end_time || '');
      const headway = Number(r.headway_secs);
      if (!tripIds.has(r.trip_id) || startSec === null || endSec === null || !Number.isFinite(headway) || headway <= 0) {
        rejections.push({ file: 'frequencies.txt', row: idx + 2, reason: 'Invalid frequency row' });
        return;
      }
      frequencies.push({ trip_id: r.trip_id, start_sec: startSec, end_sec: endSec, headway_secs: headway });
    });
  }

  return {
    dataset: { agencies, stops, routes, trips, stopTimes, calendars, calendarDates, shapes, transfers, frequencies },
    rejections,
    warnings,
    summary: {
      agencies: agencies.length,
      stops: stops.length,
      routes: routes.length,
      trips: trips.length,
      stopTimes: stopTimes.length,
      calendars: calendars.length,
      calendarDates: calendarDates.length,
      shapes: Object.keys(shapes).length,
      transfers: transfers.length,
      frequencies: frequencies.length,
    },
    canCommit: stops.length > 0 && routes.length > 0 && trips.length > 0 && stopTimes.length > 0,
  };
}

/* ============================================================================
 * 4. RAPTOR TRANSIT ROUTING ENGINE
 * ============================================================================ */

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatSecToHhMm(sec: number): string {
  const totalMin = Math.floor(sec / 60);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  const daySuffix = totalMin >= 1440 ? ' (+1d)' : '';
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}${daySuffix}`;
}

function getActiveServiceIds(dataset: GtfsDataset, isoDate: string): Set<string> {
  const yyyymmdd = isoDate.replace(/-/g, '');
  const [y, m, d] = isoDate.split('-').map(Number);
  const dow = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
  const dayKeys = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;

  const active = new Set<string>();
  for (const cal of dataset.calendars) {
    if (yyyymmdd >= cal.start_date && yyyymmdd <= cal.end_date && cal[dayKeys[dow]]) {
      active.add(cal.service_id);
    }
  }
  for (const ex of dataset.calendarDates) {
    if (ex.date === yyyymmdd) {
      if (ex.exception_type === 1) active.add(ex.service_id);
      if (ex.exception_type === 2) active.delete(ex.service_id);
    }
  }
  return active;
}

function planRaptorJourneys(params: {
  dataset: GtfsDataset;
  originStopId: string;
  destStopId: string;
  travelDate: string;
  departSec: number;
  maxTransfers?: number;
  maxWalkMeters?: number;
  minTransferSec?: number;
}): RaptorJourney[] {
  const {
    dataset,
    originStopId,
    destStopId,
    travelDate,
    departSec,
    maxTransfers = 3,
    maxWalkMeters = 800,
    minTransferSec = 180,
  } = params;

  if (!originStopId || !destStopId || originStopId === destStopId) return [];

  const stopsMap = new Map(dataset.stops.map((s) => [s.stop_id, s]));
  const routesMap = new Map(dataset.routes.map((r) => [r.route_id, r]));
  const originStop = stopsMap.get(originStopId);
  const destStop = stopsMap.get(destStopId);
  if (!originStop || !destStop) return [];

  const activeServices = getActiveServiceIds(dataset, travelDate);
  if (activeServices.size === 0) return [];

  const activeTrips = dataset.trips.filter((t) => activeServices.has(t.service_id));
  const tripMap = new Map(activeTrips.map((t) => [t.trip_id, t]));

  const tripStopTimes = new Map<string, GtfsStopTime[]>();
  for (const st of dataset.stopTimes) {
    if (!tripMap.has(st.trip_id)) continue;
    const arr = tripStopTimes.get(st.trip_id) || [];
    arr.push(st);
    tripStopTimes.set(st.trip_id, arr);
  }
  tripStopTimes.forEach((arr) => arr.sort((a, b) => a.stop_sequence - b.stop_sequence));

  for (const tripId of new Set(dataset.frequencies.map((f) => f.trip_id))) {
    const base = tripStopTimes.get(tripId);
    const trip = tripMap.get(tripId);
    if (!base?.length || !trip) continue;
    tripStopTimes.delete(tripId);
    for (const f of dataset.frequencies.filter((x) => x.trip_id === tripId)) {
      for (let t = f.start_sec; t < f.end_sec; t += f.headway_secs) {
        const key = `${tripId}@${t}`;
        const shift = t - base[0].departure_sec;
        tripMap.set(key, trip);
        tripStopTimes.set(key, base.map((st) => ({ ...st, arrival_sec: st.arrival_sec + shift, departure_sec: st.departure_sec + shift })));
      }
    }
  }

  const footpaths = new Map<string, { toStopId: string; walkSec: number; distM: number }[]>();
  const addFootpath = (from: string, to: string, distM: number, walkSec: number) => {
    const list = footpaths.get(from) || [];
    if (!list.some((f) => f.toStopId === to)) {
      list.push({ toStopId: to, walkSec, distM });
      footpaths.set(from, list);
    }
  };

  for (const tr of dataset.transfers) {
    if (tr.transfer_type === 3) continue;
    const s1 = stopsMap.get(tr.from_stop_id);
    const s2 = stopsMap.get(tr.to_stop_id);
    if (!s1 || !s2) continue;
    const distM = Math.round(haversineMeters(s1.stop_lat, s1.stop_lon, s2.stop_lat, s2.stop_lon));
    addFootpath(tr.from_stop_id, tr.to_stop_id, distM, Math.max(tr.min_transfer_time ?? minTransferSec, Math.ceil(distM / 1.25)));
  }

  const byLat = [...dataset.stops].sort((a, b) => a.stop_lat - b.stop_lat);
  for (let i = 0; i < byLat.length; i++) {
    const s1 = byLat[i];
    for (let j = i + 1; j < byLat.length; j++) {
      const s2 = byLat[j];
      if ((s2.stop_lat - s1.stop_lat) * 111000 > maxWalkMeters) break;
      const distM = Math.round(haversineMeters(s1.stop_lat, s1.stop_lon, s2.stop_lat, s2.stop_lon));
      if (distM <= maxWalkMeters) {
        const walk = Math.max(minTransferSec, Math.ceil(distM / 1.25));
        addFootpath(s1.stop_id, s2.stop_id, distM, walk);
        addFootpath(s2.stop_id, s1.stop_id, distM, walk);
      }
    }
  }

  interface Label {
    arrivalSec: number;
    leg: RaptorLeg;
    prevStopId: string | null;
    prevRound: number;
  }

  const maxRounds = maxTransfers + 1;
  const tau: Map<string, number>[] = Array.from({ length: maxRounds + 1 }, () => new Map());
  const labels: Map<string, Label>[] = Array.from({ length: maxRounds + 1 }, () => new Map());

  tau[0].set(originStopId, departSec);
  let markedStops = new Set<string>([originStopId]);

  for (const fp of footpaths.get(originStopId) || []) {
    const arr = departSec + fp.walkSec;
    tau[0].set(fp.toStopId, arr);
    labels[0].set(fp.toStopId, {
      arrivalSec: arr,
      prevStopId: originStopId,
      prevRound: 0,
      leg: {
        type: 'WALK',
        fromStop: originStop,
        toStop: stopsMap.get(fp.toStopId)!,
        distanceMeters: fp.distM,
        durationSec: fp.walkSec,
        durationMin: Math.ceil(fp.walkSec / 60),
      },
    });
    markedStops.add(fp.toStopId);
  }

  for (let k = 1; k <= maxRounds; k++) {
    tau[k - 1].forEach((t, sid) => tau[k].set(sid, t));
    labels[k - 1].forEach((l, sid) => labels[k].set(sid, l));
    const nextMarked = new Set<string>();

    tripStopTimes.forEach((stList, tripId) => {
      const trip = tripMap.get(tripId);
      const route = trip ? routesMap.get(trip.route_id) : undefined;
      if (!trip || !route || stList.length < 2) return;

      let boardIdx = -1;
      for (let i = 0; i < stList.length; i++) {
        const st = stList[i];
        const prevArr = tau[k - 1].get(st.stop_id);

        if (boardIdx === -1) {
          const requiredReady = prevArr !== undefined ? prevArr + (k > 1 ? minTransferSec : 0) : Infinity;
          if (markedStops.has(st.stop_id) && st.departure_sec >= requiredReady) {
            boardIdx = i;
          }
          continue;
        }

        const bestAtStop = tau[k].get(st.stop_id) ?? Infinity;
        if (st.arrival_sec < bestAtStop) {
          const boardSt = stList[boardIdx];
          const fromStop = stopsMap.get(boardSt.stop_id)!;
          const toStop = stopsMap.get(st.stop_id)!;
          const legStopIds = stList.slice(boardIdx, i + 1).map((x) => x.stop_id);
          const durSec = st.arrival_sec - boardSt.departure_sec;

          tau[k].set(st.stop_id, st.arrival_sec);
          labels[k].set(st.stop_id, {
            arrivalSec: st.arrival_sec,
            prevStopId: boardSt.stop_id,
            prevRound: k - 1,
            leg: {
              type: 'BUS',
              route,
              trip,
              fromStop,
              toStop,
              stopIds: legStopIds,
              departureSec: boardSt.departure_sec,
              arrivalSec: st.arrival_sec,
              departureTime: formatSecToHhMm(boardSt.departure_sec),
              arrivalTime: formatSecToHhMm(st.arrival_sec),
              durationMin: Math.max(1, Math.round(durSec / 60)),
            },
          });
          nextMarked.add(st.stop_id);
        }
      }
    });

    for (const sid of Array.from(nextMarked)) {
      const arrAtSid = tau[k].get(sid);
      if (arrAtSid === undefined) continue;
      for (const fp of footpaths.get(sid) || []) {
        const walkArr = arrAtSid + fp.walkSec;
        if (walkArr < (tau[k].get(fp.toStopId) ?? Infinity)) {
          tau[k].set(fp.toStopId, walkArr);
          labels[k].set(fp.toStopId, {
            arrivalSec: walkArr,
            prevStopId: sid,
            prevRound: k,
            leg: {
              type: 'WALK',
              fromStop: stopsMap.get(sid)!,
              toStop: stopsMap.get(fp.toStopId)!,
              distanceMeters: fp.distM,
              durationSec: fp.walkSec,
              durationMin: Math.ceil(fp.walkSec / 60),
            },
          });
          nextMarked.add(fp.toStopId);
        }
      }
    }

    markedStops = nextMarked;
    if (markedStops.size === 0) break;
  }

  const journeys: RaptorJourney[] = [];
  const seenSignatures = new Set<string>();

  for (let k = 1; k <= maxRounds; k++) {
    if (!labels[k].has(destStopId)) continue;
    const legs: RaptorLeg[] = [];
    let currStop: string | null = destStopId;
    let currRound = k;
    let guard = 0;

    while (currStop && currStop !== originStopId && guard < 20) {
      guard++;
      const lbl = labels[currRound].get(currStop);
      if (!lbl) break;
      legs.unshift(lbl.leg);
      currStop = lbl.prevStopId;
      currRound = lbl.prevRound;
    }

    const busLegs = legs.filter((l): l is RaptorBusLeg => l.type === 'BUS');
    if (busLegs.length === 0) continue;

    const sig = busLegs.map((b) => `${b.trip.trip_id}@${b.departureSec}:${b.fromStop.stop_id}->${b.toStop.stop_id}`).join('|');
    if (seenSignatures.has(sig)) continue;
    seenSignatures.add(sig);

    const firstDepSec = busLegs[0].departureSec;
    const finalArrSec = tau[k].get(destStopId)!;
    const walkMeters = legs
      .filter((l): l is RaptorWalkLeg => l.type === 'WALK')
      .reduce((acc, w) => acc + w.distanceMeters, 0);

    journeys.push({
      id: `raptor-${k}-${sig}`,
      transfers: Math.max(0, busLegs.length - 1),
      departureSec: firstDepSec,
      arrivalSec: finalArrSec,
      departureTime: formatSecToHhMm(firstDepSec),
      arrivalTime: formatSecToHhMm(finalArrSec),
      totalDurationMin: Math.max(1, Math.round((finalArrSec - departSec) / 60)),
      walkMeters,
      crossesMidnight: finalArrSec >= 86400,
      legs,
    });
  }

  return journeys.sort(
    (a, b) => a.arrivalSec - b.arrivalSec || a.totalDurationMin - b.totalDurationMin || a.transfers - b.transfers
  );
}

/* ============================================================================
 * 5. INITIAL REGISTRY & DEMO GTFS DATASET (EXPLICITLY LABELED DEMO / UNVERIFIED)
 * ============================================================================ */

const INITIAL_CITIES: CityRecord[] = [
  {
    id: 'kanpur',
    name: 'Kanpur',
    state: 'Uttar Pradesh',
    operator: 'KCTSL / Kanpur Smart City e-Bus',
    sourceUrl: 'https://kctsl.upgov.net/',
    datasetType: 'Built-in Demo GTFS Fixture (Unverified)',
    coverage: 'Kanpur Municipal Corridor (Demo)',
    license: 'Public Government Portal (UP Govt)',
    status: DATA_STATUS.ROUTE_ONLY,
    verificationStatus: 'DEMO',
    lastVerifiedDate: null,
    lastSuccessfulImport: null,
    dataFreshness: 'Demo fixture — upload official GTFS ZIP in Admin',
    isImportedDataset: false,
    center: [26.4499, 80.3319],
    zoom: 12,
  },
  {
    id: 'delhi',
    name: 'Delhi',
    state: 'NCT of Delhi',
    operator: 'DTC & DIMTS',
    sourceUrl: 'https://otd.delhi.gov.in/',
    datasetType: 'GTFS Static + GTFS-RT (Backend API Key Required)',
    coverage: 'NCT of Delhi',
    license: 'Open Transit Data Delhi',
    status: DATA_STATUS.LIVE_FEED_REGISTERED,
    verificationStatus: 'UNVERIFIED',
    lastVerifiedDate: null,
    lastSuccessfulImport: null,
    dataFreshness: 'No dataset imported yet',
    isImportedDataset: false,
    center: [28.6139, 77.209],
    zoom: 11,
  },
  {
    id: 'bengaluru',
    name: 'Bengaluru',
    state: 'Karnataka',
    operator: 'BMTC',
    sourceUrl: 'https://github.com/reclaimchennai/India_GTFS',
    datasetType: 'Community GTFS Static Archive',
    coverage: 'Bengaluru Urban',
    license: 'Open Government Data / Community GTFS',
    status: DATA_STATUS.SCHEDULED,
    verificationStatus: 'UNVERIFIED',
    lastVerifiedDate: null,
    lastSuccessfulImport: null,
    dataFreshness: 'No dataset imported yet',
    isImportedDataset: false,
    center: [12.9716, 77.5946],
    zoom: 11,
  },
  {
    id: 'chennai',
    name: 'Chennai',
    state: 'Tamil Nadu',
    operator: 'MTC Chennai',
    sourceUrl: 'https://github.com/reclaimchennai/India_GTFS',
    datasetType: 'Community GTFS Static Archive',
    coverage: 'Chennai Metropolitan Area',
    license: 'Open Transit Community',
    status: DATA_STATUS.SCHEDULED,
    verificationStatus: 'UNVERIFIED',
    lastVerifiedDate: null,
    lastSuccessfulImport: null,
    dataFreshness: 'No dataset imported yet',
    isImportedDataset: false,
    center: [13.0827, 80.2707],
    zoom: 12,
  },
  {
    id: 'lucknow',
    name: 'Lucknow',
    state: 'Uttar Pradesh',
    operator: 'LCTSL',
    sourceUrl: 'https://www.data.gov.in/',
    datasetType: 'Awaiting Open GTFS Feed',
    coverage: 'Lucknow Metropolitan Area',
    license: 'No Public Feed Published',
    status: DATA_STATUS.NO_DATA,
    verificationStatus: 'UNVERIFIED',
    lastVerifiedDate: null,
    lastSuccessfulImport: null,
    dataFreshness: 'No public dataset available',
    isImportedDataset: false,
    center: [26.8467, 80.9462],
    zoom: 12,
  },
];

const INITIAL_DEMO_DATASET: GtfsDataset = {
  agencies: [
    {
      agency_id: 'demo-kctsl',
      agency_name: 'KCTSL (Demo Fixture)',
      agency_url: 'https://kctsl.upgov.net/',
      agency_timezone: 'Asia/Kolkata',
    },
  ],
  stops: [
    { stop_id: 'knp-central', stop_name: 'Kanpur Central Station', stop_lat: 26.4539, stop_lon: 80.351, cityId: 'kanpur', isDemo: true },
    { stop_id: 'knp-rawatpur', stop_name: 'Rawatpur Crossing', stop_lat: 26.482, stop_lon: 80.3012, cityId: 'kanpur', isDemo: true },
    { stop_id: 'knp-kalyanpur', stop_name: 'Kalyanpur Crossing', stop_lat: 26.5048, stop_lon: 80.2645, cityId: 'kanpur', isDemo: true },
    { stop_id: 'knp-iit', stop_name: 'IIT Kanpur Main Gate', stop_lat: 26.5123, stop_lon: 80.2329, cityId: 'kanpur', isDemo: true },
    { stop_id: 'knp-bithoor', stop_name: 'Bithoor Bus Stand', stop_lat: 26.6126, stop_lon: 80.2718, cityId: 'kanpur', isDemo: true },
  ],
  routes: [
    {
      route_id: 'demo-k101',
      agency_id: 'demo-kctsl',
      route_short_name: 'K-101',
      route_long_name: 'Kanpur Central – IIT Kanpur (Demo)',
      route_type: 3,
      route_color: '#4776E6',
      cityId: 'kanpur',
      operator: 'KCTSL (Demo Fixture)',
      status: DATA_STATUS.ROUTE_ONLY,
      verificationStatus: 'DEMO',
    },
    {
      route_id: 'demo-k102',
      agency_id: 'demo-kctsl',
      route_short_name: 'K-102',
      route_long_name: 'Rawatpur – Bithoor (Demo)',
      route_type: 3,
      route_color: '#32A879',
      cityId: 'kanpur',
      operator: 'KCTSL (Demo Fixture)',
      status: DATA_STATUS.ROUTE_ONLY,
      verificationStatus: 'DEMO',
    },
  ],
  calendars: [
    {
      service_id: 'DEMO_DAILY',
      monday: true,
      tuesday: true,
      wednesday: true,
      thursday: true,
      friday: true,
      saturday: true,
      sunday: true,
      start_date: '20260101',
      end_date: '20271231',
    },
  ],
  calendarDates: [],
  trips: [
    { trip_id: 'demo-t1-fwd', route_id: 'demo-k101', service_id: 'DEMO_DAILY', direction_id: 0 },
    { trip_id: 'demo-t1-rev', route_id: 'demo-k101', service_id: 'DEMO_DAILY', direction_id: 1 },
    { trip_id: 'demo-t2-fwd', route_id: 'demo-k102', service_id: 'DEMO_DAILY', direction_id: 0 },
  ],
  stopTimes: [
    { trip_id: 'demo-t1-fwd', arrival_sec: 9 * 3600, departure_sec: 9 * 3600, stop_id: 'knp-central', stop_sequence: 1 },
    { trip_id: 'demo-t1-fwd', arrival_sec: 9 * 3600 + 18 * 60, departure_sec: 9 * 3600 + 18 * 60, stop_id: 'knp-rawatpur', stop_sequence: 2 },
    { trip_id: 'demo-t1-fwd', arrival_sec: 9 * 3600 + 32 * 60, departure_sec: 9 * 3600 + 32 * 60, stop_id: 'knp-kalyanpur', stop_sequence: 3 },
    { trip_id: 'demo-t1-fwd', arrival_sec: 9 * 3600 + 44 * 60, departure_sec: 9 * 3600 + 44 * 60, stop_id: 'knp-iit', stop_sequence: 4 },

    { trip_id: 'demo-t1-rev', arrival_sec: 10 * 3600, departure_sec: 10 * 3600, stop_id: 'knp-iit', stop_sequence: 1 },
    { trip_id: 'demo-t1-rev', arrival_sec: 10 * 3600 + 12 * 60, departure_sec: 10 * 3600 + 12 * 60, stop_id: 'knp-kalyanpur', stop_sequence: 2 },
    { trip_id: 'demo-t1-rev', arrival_sec: 10 * 3600 + 26 * 60, departure_sec: 10 * 3600 + 26 * 60, stop_id: 'knp-rawatpur', stop_sequence: 3 },
    { trip_id: 'demo-t1-rev', arrival_sec: 10 * 3600 + 44 * 60, departure_sec: 10 * 3600 + 44 * 60, stop_id: 'knp-central', stop_sequence: 4 },

    { trip_id: 'demo-t2-fwd', arrival_sec: 9 * 3600 + 25 * 60, departure_sec: 9 * 3600 + 25 * 60, stop_id: 'knp-rawatpur', stop_sequence: 1 },
    { trip_id: 'demo-t2-fwd', arrival_sec: 9 * 3600 + 40 * 60, departure_sec: 9 * 3600 + 40 * 60, stop_id: 'knp-kalyanpur', stop_sequence: 2 },
    { trip_id: 'demo-t2-fwd', arrival_sec: 10 * 3600 + 15 * 60, departure_sec: 10 * 3600 + 15 * 60, stop_id: 'knp-bithoor', stop_sequence: 3 },
  ],
  shapes: {},
  transfers: [],
  frequencies: [],
};

/* ============================================================================
 * 6. REUSABLE COMPONENTS (STATUS BADGE & KEYBOARD AUTOCOMPLETE)
 * ============================================================================ */

function StatusBadge({ status, verification }: { status: DataStatus; verification?: VerificationStatus }) {
  let color = '#7C8796';
  if (status === DATA_STATUS.LIVE_FEED_REGISTERED) color = '#D99B43';
  else if (status === DATA_STATUS.SCHEDULED) color = '#4776E6';
  else if (status === DATA_STATUS.ROUTE_ONLY) color = '#D99B43';
  else if (status === DATA_STATUS.NO_DATA) color = '#D85B66';

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className="neu-inset-sm inline-flex items-center gap-1.5 px-2.5 py-1 text-[10px] font-bold tracking-wide uppercase"
        style={{ color }}
      >
        <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} aria-hidden="true" />
        <span>{status}</span>
      </span>
      {verification && verification !== 'VERIFIED' && (
        <span className="neu-inset-sm px-2 py-1 text-[10px] font-bold uppercase text-[#D85B66]">
          {verification}
        </span>
      )}
    </div>
  );
}

interface StopAutocompleteProps {
  id: string;
  label: string;
  placeholder: string;
  stops: GtfsStop[];
  selectedStopId: string;
  onSelectStop: (stop: GtfsStop | null) => void;
  icon?: React.ReactNode;
}

function StopAutocomplete({
  id,
  label,
  placeholder,
  stops,
  selectedStopId,
  onSelectStop,
  icon,
}: StopAutocompleteProps) {
  const selectedStop = useMemo(
    () => stops.find((s) => s.stop_id === selectedStopId) || null,
    [stops, selectedStopId]
  );
  const [query, setQuery] = useState<string>(selectedStop?.stop_name || '');
  const [open, setOpen] = useState<boolean>(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);

  useEffect(() => {
    if (selectedStop) setQuery(selectedStop.stop_name);
  }, [selectedStop?.stop_id, selectedStop?.stop_name]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return stops.filter((s) => s.stop_name.toLowerCase().includes(q)).slice(0, 6);
  }, [query, stops]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      setActiveIndex(0);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(1, matches.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? matches.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && open && activeIndex >= 0 && matches[activeIndex]) {
      e.preventDefault();
      onSelectStop(matches[activeIndex]);
      setQuery(matches[activeIndex].stop_name);
      setOpen(false);
      setActiveIndex(-1);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const listboxId = `${id}-listbox`;

  return (
    <div className="relative">
      <label htmlFor={id} className="block text-[11px] font-bold uppercase tracking-wider text-[#7C8796] mb-1.5 ml-1">
        {label}
      </label>
      <div className="relative flex items-center">
        {icon && <span className="absolute left-3.5 pointer-events-none">{icon}</span>}
        <input
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open && matches.length > 0}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeIndex >= 0 ? `${id}-opt-${activeIndex}` : undefined}
          value={query}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 180)}
          onKeyDown={handleKeyDown}
          onChange={(e) => {
            const val = e.target.value;
            setQuery(val);
            setOpen(true);
            setActiveIndex(0);
            const exact = stops.find((s) => s.stop_name.toLowerCase() === val.trim().toLowerCase());
            onSelectStop(exact || null);
          }}
          placeholder={placeholder}
          className={`neu-input w-full ${icon ? 'pl-10' : 'pl-4'} pr-4 py-3 text-sm font-medium`}
        />
      </div>

      {open && matches.length > 0 && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-30 left-0 right-0 mt-2 neu-raised-sm p-2 space-y-1"
        >
          {matches.map((st, idx) => (
            <button
              type="button"
              key={st.stop_id}
              id={`${id}-opt-${idx}`}
              role="option"
              aria-selected={idx === activeIndex || st.stop_id === selectedStopId}
              onMouseDown={() => {
                onSelectStop(st);
                setQuery(st.stop_name);
                setOpen(false);
                setActiveIndex(-1);
              }}
              className={`w-full text-left px-3 py-2 rounded-xl text-sm flex items-center justify-between border-none cursor-pointer ${
                idx === activeIndex ? 'bg-[#dfe4ea]' : 'bg-transparent hover:bg-[#dfe4ea]'
              }`}
            >
              <span className="font-semibold text-[#303846]">{st.stop_name}</span>
              <span className="text-[11px] uppercase text-[#7C8796]">{st.cityId}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
interface IndiaBusMapProps {
  center?: LatLngTuple;
  zoom?: number;
  heightClass?: string;
  dataset: GtfsDataset;
  routes?: GtfsRoute[];
  stops?: GtfsStop[];
  liveVehicles?: LiveVehicleObservation[];
  selectedRouteId?: string | null;
  highlightedJourney?: RaptorJourney | null;
  userLocation?: UserLocation | null;
  radiusMeters?: number | null;
  showRoutes?: boolean;
  showStops?: boolean;
  tileLayerMode?: TileLayerMode;
  onSelectStop?: ((stop: GtfsStop) => void) | null;
  mapApiRef?: React.MutableRefObject<LeafletMap | null> | null;
}

const NO_ROUTES: GtfsRoute[] = [];
const NO_STOPS: GtfsStop[] = [];
const NO_VEHICLES: LiveVehicleObservation[] = [];

function IndiaBusMap({
  center = [22.5937, 78.9629],
  zoom = 5,
  heightClass = 'h-[480px]',
  dataset,
  routes = NO_ROUTES,
  stops = NO_STOPS,
  liveVehicles = NO_VEHICLES,
  selectedRouteId = null,
  highlightedJourney = null,
  userLocation = null,
  radiusMeters = null,
  showRoutes = true,
  showStops = true,
  tileLayerMode = 'osm',
  onSelectStop = null,
  mapApiRef = null,
}: IndiaBusMapProps) {
  const { loaded: leafletReady, error: leafletError, retry: retryLeaflet } = useLeaflet();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<LeafletMap | null>(null);
  const tileLayerRef = useRef<LeafletTileLayer | null>(null);
  const layersGroupRef = useRef<LeafletLayerGroup | null>(null);
  const onSelectStopRef = useRef(onSelectStop);

  useEffect(() => {
    onSelectStopRef.current = onSelectStop;
  }, [onSelectStop]);

  useEffect(() => {
    if (!leafletReady || !containerRef.current || mapInstanceRef.current || !window.L) return;
    const L = window.L;
    const container = containerRef.current;
    const map = L.map(container, { center, zoom, zoomControl: false, attributionControl: true });
    const layerGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    layersGroupRef.current = layerGroup;
    if (mapApiRef) mapApiRef.current = map;

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        window.requestAnimationFrame(() => {
          mapInstanceRef.current?.invalidateSize({ pan: false, animate: false });
        });
      });
      resizeObserver.observe(container);
    }

    return () => {
      resizeObserver?.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      layersGroupRef.current = null;
      if (mapApiRef) mapApiRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leafletReady]);

  useEffect(() => {
    if (!leafletReady || !mapInstanceRef.current || !window.L) return;
    const L = window.L;
    const map = mapInstanceRef.current;
    if (tileLayerRef.current) map.removeLayer(tileLayerRef.current);

    const tileUrl =
      tileLayerMode === 'positron'
        ? 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attribution =
      tileLayerMode === 'positron'
        ? '&copy; OpenStreetMap &copy; CARTO'
        : '&copy; OpenStreetMap contributors';

    tileLayerRef.current = L.tileLayer(tileUrl, { attribution, maxZoom: 19 }).addTo(map);
  }, [leafletReady, tileLayerMode]);

  const centerLat = center[0];
  const centerLng = center[1];
  useEffect(() => {
    if (!mapInstanceRef.current || highlightedJourney) return;
    mapInstanceRef.current.setView([centerLat, centerLng], zoom, { animate: true });
  }, [centerLat, centerLng, zoom, highlightedJourney]);

  useEffect(() => {
    if (!leafletReady || !layersGroupRef.current || !mapInstanceRef.current || !window.L) return;
    const L = window.L;
    const group = layersGroupRef.current;
    group.clearLayers();

    const stopsMap = new Map(dataset.stops.map((s) => [s.stop_id, s]));

    // 1. Route Corridors (GTFS shapes when available, else ordered stop coordinates)
    if (showRoutes && !highlightedJourney) {
      routes.forEach((rt) => {
        const trip = dataset.trips.find((t) => t.route_id === rt.route_id);
        if (!trip) return;

        let latlngs: LatLngTuple[] = [];
        if (trip.shape_id && dataset.shapes[trip.shape_id]?.length >= 2) {
          latlngs = dataset.shapes[trip.shape_id];
        } else {
          const tripSts = dataset.stopTimes
            .filter((st) => st.trip_id === trip.trip_id)
            .sort((a, b) => a.stop_sequence - b.stop_sequence);
          latlngs = tripSts
            .map((st) => stopsMap.get(st.stop_id))
            .filter((s): s is GtfsStop => Boolean(s))
            .map((s) => [s.stop_lat, s.stop_lon]);
        }

        if (latlngs.length < 2) return;
        const isSelected = selectedRouteId === rt.route_id;
        L.polyline(latlngs, {
          color: rt.route_color || '#4776E6',
          weight: isSelected ? 6 : 3.5,
          opacity: selectedRouteId ? (isSelected ? 0.95 : 0.25) : 0.75,
          lineJoin: 'round',
        })
          .bindPopup(createRoutePopupElement(rt, latlngs.length))
          .addTo(group);
      });
    }

    // 2. Highlighted RAPTOR Journey
    if (highlightedJourney) {
      const boundsPoints: LatLngTuple[] = [];
      highlightedJourney.legs.forEach((leg) => {
        if (leg.type === 'BUS') {
          const pts: LatLngTuple[] = leg.stopIds
            .map((sid) => stopsMap.get(sid))
            .filter((s): s is GtfsStop => Boolean(s))
            .map((s) => [s.stop_lat, s.stop_lon]);
          pts.forEach((p) => boundsPoints.push(p));

          L.polyline(pts, {
            color: leg.route.route_color || '#4776E6',
            weight: 6,
            opacity: 0.95,
          }).addTo(group);

          leg.stopIds.forEach((sid, idx) => {
            const st = stopsMap.get(sid);
            if (!st) return;
            const isEnd = idx === 0 || idx === leg.stopIds.length - 1;
            L.circleMarker([st.stop_lat, st.stop_lon], {
              radius: isEnd ? 7 : 4.5,
              color: '#ffffff',
              weight: 2,
              fillColor: isEnd ? '#4776E6' : leg.route.route_color,
              fillOpacity: 1,
            })
              .bindPopup(createStopPopupElement(st, `Route ${leg.route.route_short_name}`))
              .addTo(group);
          });
        } else {
          const pts: LatLngTuple[] = [
            [leg.fromStop.stop_lat, leg.fromStop.stop_lon],
            [leg.toStop.stop_lat, leg.toStop.stop_lon],
          ];
          pts.forEach((p) => boundsPoints.push(p));
          L.polyline(pts, { color: '#303846', weight: 4, dashArray: '6, 8', opacity: 0.85 }).addTo(group);
        }
      });

      if (boundsPoints.length >= 2) {
        mapInstanceRef.current.fitBounds(boundsPoints, { padding: [45, 45] });
      }
    }

    // 3. Bus Stops
    if (showStops && !highlightedJourney) {
      stops.forEach((st) => {
        const marker = L.circleMarker([st.stop_lat, st.stop_lon], {
          radius: 5,
          color: '#ffffff',
          weight: 2,
          fillColor: '#4776E6',
          fillOpacity: 0.95,
        }).addTo(group);

        marker.bindPopup(createStopPopupElement(st));
        marker.on('click', () => onSelectStopRef.current?.(st));
      });
    }

    // 4. Genuine Live GPS Vehicle Observations ONLY (never synthetic)
    liveVehicles.forEach((v) => {
      const fillColor = v.isStale ? '#D99B43' : '#32A879';
      const icon = L.divIcon({
        className: 'indiabus-live-marker',
        html: `<div style="background:${fillColor};color:#fff;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;padding:3px 7px;border-radius:10px;border:2px solid #fff;box-shadow:0 3px 8px rgba(48,56,70,0.35);white-space:nowrap;transform:translate(-50%,-50%);">${escapeHtml(
          v.routeNumber || v.vehicleId
        )}</div>`,
        iconSize: [44, 22],
        iconAnchor: [0, 0],
      });

      const popupEl = document.createElement('div');
      popupEl.style.fontSize = '12px';
      popupEl.textContent = `Vehicle ${v.vehicleId} • ${
        v.isStale ? 'Stale GPS' : 'Live GPS'
      } (${v.freshnessSec}s ago)`;

      L.marker([v.lat, v.lng], { icon }).bindPopup(popupEl).addTo(group);
    });

    // 5. User Location & Radius
    if (userLocation) {
      const locPopup = document.createElement('div');
      locPopup.style.fontWeight = '700';
      locPopup.style.fontSize = '12px';
      locPopup.textContent = userLocation.label;

      L.circleMarker([userLocation.lat, userLocation.lng], {
        radius: 8,
        color: '#ffffff',
        weight: 3,
        fillColor: '#4776E6',
        fillOpacity: 1,
      })
        .bindPopup(locPopup)
        .addTo(group);

      if (radiusMeters) {
        L.circle([userLocation.lat, userLocation.lng], {
          radius: radiusMeters,
          color: '#4776E6',
          weight: 2,
          fillColor: '#4776E6',
          fillOpacity: 0.08,
          dashArray: '6, 6',
        }).addTo(group);
      }
    }
  }, [
    leafletReady,
    dataset,
    routes,
    stops,
    liveVehicles,
    selectedRouteId,
    highlightedJourney,
    userLocation,
    radiusMeters,
    showRoutes,
    showStops,
  ]);

  return (
    <div className={`relative w-full ${heightClass} neu-raised p-2.5 overflow-hidden`}>
      <div className="w-full h-full rounded-[14px] overflow-hidden relative">
        {leafletError ? (
          <div role="alert" className="w-full h-full flex flex-col items-center justify-center bg-[#E8ECF1] text-[#303846] gap-3 p-6 text-center">
            <AlertTriangle className="w-7 h-7 text-[#D85B66]" />
            <div className="text-sm font-bold">Map Engine Unavailable</div>
            <p className="text-xs text-[#7C8796] max-w-md">{leafletError}</p>
            <button type="button" onClick={retryLeaflet} className="neu-btn-primary px-4 py-2 text-xs">
              Retry Loading Map
            </button>
          </div>
        ) : !leafletReady ? (
          <div className="w-full h-full flex flex-col items-center justify-center bg-[#E8ECF1] text-[#7C8796] gap-3">
            <RefreshCw className="w-6 h-6 animate-spin text-[#4776E6]" />
            <span className="text-sm font-medium">Loading OpenStreetMap &amp; Leaflet Engine…</span>
          </div>
        ) : (
          <div ref={containerRef} className="w-full h-full" aria-label="Interactive IndiaBus map" />
        )}
      </div>
    </div>
  );
}

/* ============================================================================
 * 7. MAIN APPLICATION
 * ============================================================================ */

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTabId>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);

  const [cities, setCities] = useState<CityRecord[]>(INITIAL_CITIES);
  const [dataset, setDataset] = useState<GtfsDataset>(INITIAL_DEMO_DATASET);
  const [liveVehicles, setLiveVehicles] = useState<LiveVehicleObservation[]>([]);

  // Poll the backend for Delhi live bus positions every 15 seconds.
  useEffect(() => {
    const feedId = import.meta.env.VITE_DELHI_FEED_ID;
    if (!feedId) {
      console.warn('Set VITE_DELHI_FEED_ID in .env to enable live buses.');
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const data = await fetchLiveBuses(feedId, { minLat: 28.4, minLng: 76.84, maxLat: 28.89, maxLng: 77.35 });
        if (data.error) console.warn('Live feed:', data.error);
        const feedTimestamp = Date.parse(data.lastUpdated);
        if (!cancelled) {
          setLiveVehicles(
            data.mode === 'live'
              ? data.vehicles.map((v) => ({ ...v, feedTimestamp, sourceTimestamp: feedTimestamp - v.freshnessSec * 1000 }))
              : []
          );
        }
      } catch (err) {
        console.error('Live bus request failed:', err);
        if (!cancelled) setLiveVehicles([]);
      }
      if (!cancelled) timer = window.setTimeout(load, 15000);
    };
    load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);
  const [importLogs, setImportLogs] = useState<ImportLogEntry[]>([
    {
      id: 'log-init',
      time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
      source: 'IndiaBus Startup',
      status: 'SUCCESS',
      message: 'Loaded DEMO Kanpur GTFS fixture (5 stops, 2 routes). Live GPS vehicles: 0 (backend required).',
    },
  ]);

  const [trackerRouteId, setTrackerRouteId] = useState<string>('demo-k101');
  const [planPreset, setPlanPreset] = useState<PlanPreset>({ fromId: 'knp-central', toId: 'knp-iit' });
  const [liveMapFocus, setLiveMapFocus] = useState<LiveMapFocus>({
    center: [26.48, 80.3],
    zoom: 12,
    cityId: 'all',
  });

  const stats = useMemo(
    () => ({
      supportedCities: cities.filter((c) => c.status !== DATA_STATUS.NO_DATA).length,
      operators: new Set(cities.map((c) => c.operator)).size,
      routesCount: dataset.routes.length,
      stopsCount: dataset.stops.length,
      liveVehicles: liveVehicles.length,
    }),
    [cities, dataset, liveVehicles]
  );

  const openTracker = useCallback((routeId: string) => {
    setTrackerRouteId(routeId);
    setActiveTab('tracker');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openCityOnMap = useCallback((city: CityRecord) => {
    setLiveMapFocus({ center: city.center, zoom: city.zoom || 12, cityId: city.id });
    setActiveTab('live');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleHeroSearch = useCallback((fromId: string, toId: string) => {
    setPlanPreset({ fromId, toId });
    setActiveTab('plan');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const navItems: { id: NavTabId; label: string }[] = [
    { id: 'home', label: 'Home' },
    { id: 'live', label: 'Live Map' },
    { id: 'plan', label: 'Plan Journey' },
    { id: 'routes', label: 'Bus Routes' },
    { id: 'nearby', label: 'Nearby Stops' },
    { id: 'cities', label: 'Cities' },
    { id: 'about', label: 'About' },
  ];

  return (
    <div className="min-h-screen bg-[#E8ECF1] text-[#303846] flex flex-col">
      <style>{NEUMORPHIC_STYLES}</style>

      <header className="sticky top-0 z-50 bg-[#E8ECF1]/95 backdrop-blur-sm px-4 sm:px-6 lg:px-8 py-3.5">
        <div className="max-w-7xl mx-auto neu-raised px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => setActiveTab('home')}
            className="flex items-center gap-3 text-left bg-transparent border-none cursor-pointer group"
          >
            <div className="w-10 h-10 neu-raised-sm flex items-center justify-center text-[#4776E6] group-hover:scale-105 transition-transform">
              <Bus className="w-5 h-5" />
            </div>
            <div>
              <div className="text-lg font-extrabold tracking-tight text-[#303846] leading-none">
                India<span className="text-[#4776E6]">Bus</span>
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-widest text-[#7C8796] mt-0.5">
                Public Transit Network
              </div>
            </div>
          </button>

          <nav className="hidden lg:flex items-center gap-1.5" aria-label="Main navigation">
            {navItems.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                aria-current={activeTab === item.id ? 'page' : undefined}
                className={`px-3.5 py-2 text-sm font-semibold transition-all border-none cursor-pointer ${
                  activeTab === item.id
                    ? 'neu-tab-active'
                    : 'bg-transparent text-[#7C8796] hover:text-[#303846] rounded-xl'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              title="Admin & GTFS Data Importer"
              aria-label="Admin & GTFS Data Importer"
              className={`w-10 h-10 flex items-center justify-center transition-all ${
                activeTab === 'admin'
                  ? 'neu-tab-active rounded-full'
                  : 'neu-btn-circle text-[#7C8796] hover:text-[#4776E6]'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden w-10 h-10 neu-btn-circle flex items-center justify-center text-[#303846]"
              aria-label="Toggle Menu"
              aria-expanded={mobileMenuOpen}
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <nav aria-label="Mobile navigation" className="lg:hidden max-w-7xl mx-auto mt-3 neu-raised p-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {navItems.map((item) => (
              <button
                type="button"
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`px-3 py-2.5 text-sm font-semibold text-center border-none cursor-pointer ${
                  activeTab === item.id ? 'neu-tab-active' : 'neu-btn text-[#7C8796]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {activeTab === 'home' && (
          <HomePage
            stats={stats}
            cities={cities}
            dataset={dataset}
            liveVehicles={liveVehicles}
            onSearchJourney={handleHeroSearch}
            onOpenCityMap={openCityOnMap}
            onOpenTracker={openTracker}
            onNavigate={setActiveTab}
          />
        )}
        {activeTab === 'live' && (
          <LiveMapPage
            cities={cities}
            dataset={dataset}
            liveVehicles={liveVehicles}
            initialFocus={liveMapFocus}
            onOpenAdmin={() => setActiveTab('admin')}
          />
        )}
        {activeTab === 'plan' && (
          <PlanJourneyPage
            dataset={dataset}
            preset={planPreset}
            onOpenTracker={openTracker}
          />
        )}
        {activeTab === 'routes' && (
          <BusRoutesPage
            cities={cities}
            dataset={dataset}
            onOpenTracker={openTracker}
          />
        )}
        {activeTab === 'nearby' && (
          <NearbyStopsPage
            cities={cities}
            dataset={dataset}
            onOpenTracker={openTracker}
          />
        )}
        {activeTab === 'cities' && (
          <CitiesRegistryPage
            cities={cities}
            dataset={dataset}
            onOpenCityMap={openCityOnMap}
          />
        )}
        {activeTab === 'tracker' && (
          <IndividualTrackerPage
            route={dataset.routes.find((r) => r.route_id === trackerRouteId) || dataset.routes[0]}
            dataset={dataset}
            liveVehicles={liveVehicles}
            onBack={() => setActiveTab('routes')}
          />
        )}
        {activeTab === 'about' && <AboutPage />}
        {activeTab === 'admin' && (
          <AdminDashboardPage
            cities={cities}
            setCities={setCities}
            dataset={dataset}
            setDataset={setDataset}
            importLogs={importLogs}
            setImportLogs={setImportLogs}
          />
        )}
      </main>

      <footer className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 mt-6">
        <div className="neu-raised px-6 py-5 flex flex-col md:flex-row items-center justify-between gap-4 text-xs text-[#7C8796]">
          <div className="flex items-center gap-2.5">
            <Bus className="w-4 h-4 text-[#4776E6]" />
            <span className="font-bold text-[#303846]">IndiaBus</span>
            <span>•</span>
            <span>Open Public Transport Discovery &amp; RAPTOR Journey Planning</span>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <span>Map Data © OpenStreetMap contributors</span>
            <span>•</span>
            <span>Zero Synthetic GPS Policy</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

/* ============================================================================
 * 8. PAGES
 * ============================================================================ */

function HomePage({
  stats,
  cities,
  dataset,
  liveVehicles,
  onSearchJourney,
  onOpenCityMap,
  onOpenTracker,
  onNavigate,
}: {
  stats: { supportedCities: number; operators: number; routesCount: number; stopsCount: number; liveVehicles: number };
  cities: CityRecord[];
  dataset: GtfsDataset;
  liveVehicles: LiveVehicleObservation[];
  onSearchJourney: (fromId: string, toId: string) => void;
  onOpenCityMap: (city: CityRecord) => void;
  onOpenTracker: (routeId: string) => void;
  onNavigate: (tab: NavTabId) => void;
}) {
  const [fromId, setFromId] = useState<string>(dataset.stops[0]?.stop_id || '');
  const [toId, setToId] = useState<string>(dataset.stops[3]?.stop_id || dataset.stops[1]?.stop_id || '');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = () => {
    if (!fromId || !toId) {
      setError('Please select valid origin and destination stops from the suggestions.');
      return;
    }
    if (fromId === toId) {
      setError('Origin and destination stops must be different.');
      return;
    }
    setError(null);
    onSearchJourney(fromId, toId);
  };

  return (
    <div className="space-y-10">
      <section className="neu-raised p-6 sm:p-10 lg:p-12">
        <div className="max-w-3xl">
          <div className="neu-inset-sm inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-bold text-[#4776E6] mb-5">
            <Radio className="w-3.5 h-3.5" />
            <span>OPEN INDIAN TRANSIT REGISTRY • GTFS &amp; RAPTOR ROUTING</span>
          </div>
          <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight text-[#303846] leading-[1.12]">
            India&apos;s Public Buses. <span className="text-[#4776E6]">All on One Map.</span>
          </h1>
          <p className="text-base sm:text-lg text-[#7C8796] mt-4 leading-relaxed">
            Discover bus corridors, inspect verified GTFS timetables, and plan multi-transfer
            journeys across India without synthetic GPS markers.
          </p>
        </div>

        <div className="mt-8 neu-raised-sm p-4 sm:p-5">
          <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr_auto] gap-3 items-end">
            <StopAutocomplete
              id="hero-from"
              label="From"
              placeholder="Search starting bus stop…"
              stops={dataset.stops}
              selectedStopId={fromId}
              onSelectStop={(s) => {
                setFromId(s?.stop_id || '');
                setError(null);
              }}
              icon={<MapPin className="w-4 h-4 text-[#4776E6]" />}
            />

            <div className="flex justify-center pb-1">
              <button
                type="button"
                aria-label="Swap origin and destination"
                onClick={() => {
                  setFromId(toId);
                  setToId(fromId);
                }}
                className="w-10 h-10 neu-btn-circle flex items-center justify-center text-[#4776E6]"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>

            <StopAutocomplete
              id="hero-to"
              label="To"
              placeholder="Search destination bus stop…"
              stops={dataset.stops}
              selectedStopId={toId}
              onSelectStop={(s) => {
                setToId(s?.stop_id || '');
                setError(null);
              }}
              icon={<Navigation className="w-4 h-4 text-[#32A879]" />}
            />

            <button
              type="button"
              onClick={handleSubmit}
              className="neu-btn-primary w-full lg:w-auto px-7 py-3 text-sm flex items-center justify-center gap-2"
            >
              <Search className="w-4 h-4" />
              <span>Plan Journey</span>
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs font-semibold text-[#D85B66] mt-3 ml-1">
              {error}
            </p>
          )}
        </div>
      </section>

      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        {[
          { label: 'Registry Cities', value: stats.supportedCities, accent: '#4776E6' },
          { label: 'Operators Listed', value: stats.operators, accent: '#303846' },
          { label: 'Loaded Routes', value: stats.routesCount, accent: '#4776E6' },
          { label: 'Loaded Stops', value: stats.stopsCount, accent: '#303846' },
          {
            label: 'Live GPS Vehicles',
            value: stats.liveVehicles,
            accent: stats.liveVehicles > 0 ? '#32A879' : '#7C8796',
            note: stats.liveVehicles === 0 ? 'No live feed connected' : 'Live GPS',
          },
        ].map((item) => (
          <div key={item.label} className="neu-raised p-5 flex flex-col justify-between">
            <span className="text-xs font-semibold text-[#7C8796]">{item.label}</span>
            <div className="font-mono-num text-3xl font-bold mt-2" style={{ color: item.accent }}>
              {item.value}
            </div>
            {item.note && <span className="text-[10px] text-[#7C8796] mt-1 font-medium">{item.note}</span>}
          </div>
        ))}
      </section>

      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-bold text-[#303846]">Interactive Corridor Map</h2>
            <p className="text-sm text-[#7C8796] mt-1">
              Showing loaded route corridors and stops. No synthetic vehicle markers are rendered.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('live')}
            className="neu-btn-primary px-5 py-2.5 text-sm inline-flex items-center gap-2 self-start sm:self-auto"
          >
            <span>Open Live Map</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <IndiaBusMap
          center={[26.49, 80.3]}
          zoom={11}
          heightClass="h-[400px]"
          dataset={dataset}
          routes={dataset.routes}
          stops={dataset.stops}
          liveVehicles={liveVehicles}
        />
      </section>

      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {cities.slice(0, 3).map((city) => (
          <div key={city.id} className="neu-raised p-5 flex flex-col justify-between gap-4">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-lg font-bold text-[#303846]">{city.name}</h3>
                  <p className="text-xs text-[#7C8796]">{city.state}</p>
                </div>
                <StatusBadge status={city.status} verification={city.verificationStatus} />
              </div>
              <p className="text-xs font-semibold text-[#303846] mt-3">{city.operator}</p>
              <p className="text-xs text-[#7C8796] mt-1">{city.dataFreshness}</p>
            </div>
            <button
              type="button"
              onClick={() => onOpenCityMap(city)}
              className="neu-btn px-3.5 py-2 text-xs font-bold text-[#4776E6] self-end"
            >
              View on Map
            </button>
          </div>
        ))}
      </section>

      <section className="neu-raised p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-6 h-6 text-[#32A879] shrink-0 mt-0.5" />
          <div>
            <h2 className="text-base font-bold text-[#303846]">Data Honesty &amp; Provenance Guarantee</h2>
            <p className="text-xs sm:text-sm text-[#7C8796] mt-1">
              Built-in demo data is explicitly labeled <strong>DEMO</strong>. Upload a genuine GTFS
              ZIP archive in Admin to replace or augment the network with verified timetables.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onOpenTracker(dataset.routes[0]?.route_id || '')}
          className="neu-btn px-4 py-2 text-xs font-bold text-[#4776E6] shrink-0"
        >
          Inspect Timetable →
        </button>
      </section>
    </div>
  );
}

function LiveMapPage({
  cities,
  dataset,
  liveVehicles,
  initialFocus,
  onOpenAdmin,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  liveVehicles: LiveVehicleObservation[];
  initialFocus: LiveMapFocus;
  onOpenAdmin: () => void;
}) {
  const mapApiRef = useRef<LeafletMap | null>(null);
  const [selectedCityId, setSelectedCityId] = useState<string>(initialFocus.cityId || 'all');
  const [showRoutes, setShowRoutes] = useState<boolean>(true);
  const [showStops, setShowStops] = useState<boolean>(true);
  const [tileMode, setTileMode] = useState<TileLayerMode>('osm');
  const [mapView, setMapView] = useState<{ center: LatLngTuple; zoom: number }>({
    center: initialFocus.center,
    zoom: initialFocus.zoom,
  });

  useEffect(() => {
    setSelectedCityId(initialFocus.cityId || 'all');
    setMapView({ center: initialFocus.center, zoom: initialFocus.zoom });
  }, [initialFocus]);

  const filteredRoutes = useMemo(
    () => dataset.routes.filter((r) => selectedCityId === 'all' || r.cityId === selectedCityId),
    [dataset.routes, selectedCityId]
  );

  const filteredStops = useMemo(
    () => dataset.stops.filter((s) => selectedCityId === 'all' || s.cityId === selectedCityId),
    [dataset.stops, selectedCityId]
  );

  const handleCityChange = (cid: string) => {
    setSelectedCityId(cid);
    if (cid === 'all') {
      setMapView({ center: [22.5937, 78.9629], zoom: 5 });
    } else {
      const c = cities.find((x) => x.id === cid);
      if (c) setMapView({ center: c.center, zoom: c.zoom || 12 });
    }
  };

  return (
    <div className="space-y-4">
      <div className="neu-raised-sm px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 neu-inset-sm flex items-center justify-center text-[#D99B43] shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </div>
          <div className="text-xs sm:text-sm">
            <span className="font-bold text-[#303846]">
              {liveVehicles.length > 0
                ? `${liveVehicles.length} vehicle positions from the backend.`
                : 'No Live Vehicle Positions Available.'}
            </span>{' '}
            <span className="text-[#7C8796]">
              Showing {filteredRoutes.length} route corridors and {filteredStops.length} stops.
              Live GPS is currently connected for Delhi only.
            </span>
          </div>
        </div>
        <button type="button" onClick={onOpenAdmin} className="neu-btn px-4 py-2 text-xs font-bold text-[#4776E6] shrink-0">
          Admin Pipeline
        </button>
      </div>

      <div className="neu-raised p-4 flex flex-wrap items-center justify-between gap-3">
        <select
          aria-label="Filter by city"
          value={selectedCityId}
          onChange={(e) => handleCityChange(e.target.value)}
          className="neu-input px-4 py-2.5 text-sm font-semibold cursor-pointer"
        >
          <option value="all">All Loaded Cities</option>
          {cities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} ({c.state})
            </option>
          ))}
        </select>

        <div className="flex items-center gap-2">
          <button
            type="button"
            aria-pressed={showStops}
            onClick={() => setShowStops((v) => !v)}
            className={`px-3.5 py-2 text-xs font-bold ${showStops ? 'neu-tab-active' : 'neu-btn text-[#7C8796]'}`}
          >
            Stops ({filteredStops.length})
          </button>
          <button
            type="button"
            aria-pressed={showRoutes}
            onClick={() => setShowRoutes((v) => !v)}
            className={`px-3.5 py-2 text-xs font-bold ${showRoutes ? 'neu-tab-active' : 'neu-btn text-[#7C8796]'}`}
          >
            Corridors ({filteredRoutes.length})
          </button>
        </div>
      </div>

      <div className="relative">
        <IndiaBusMap
          center={mapView.center}
          zoom={mapView.zoom}
          heightClass="h-[560px]"
          dataset={dataset}
          routes={filteredRoutes}
          stops={filteredStops}
          liveVehicles={liveVehicles}
          showRoutes={showRoutes}
          showStops={showStops}
          tileLayerMode={tileMode}
          mapApiRef={mapApiRef}
        />

        <div className="absolute top-6 right-6 z-20 flex flex-col gap-2.5">
          <button type="button" aria-label="Zoom in" onClick={() => mapApiRef.current?.zoomIn()} className="w-10 h-10 neu-btn-circle flex items-center justify-center text-[#303846]">
            <Plus className="w-4 h-4" />
          </button>
          <button type="button" aria-label="Zoom out" onClick={() => mapApiRef.current?.zoomOut()} className="w-10 h-10 neu-btn-circle flex items-center justify-center text-[#303846]">
            <Minus className="w-4 h-4" />
          </button>
          <button type="button" aria-label="Reset view" onClick={() => handleCityChange('all')} className="w-10 h-10 neu-btn-circle flex items-center justify-center text-[#303846]">
            <RotateCcw className="w-4 h-4" />
          </button>
          <button type="button" aria-label="Switch map layer" onClick={() => setTileMode((m) => (m === 'osm' ? 'positron' : 'osm'))} className="w-10 h-10 neu-btn-circle flex items-center justify-center text-[#303846]">
            <Layers className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

function PlanJourneyPage({
  dataset,
  preset,
  onOpenTracker,
}: {
  dataset: GtfsDataset;
  preset: PlanPreset;
  onOpenTracker: (routeId: string) => void;
}) {
  const [fromId, setFromId] = useState<string>(preset.fromId);
  const [toId, setToId] = useState<string>(preset.toId);
  const [travelDate, setTravelDate] = useState<string>(() => new Date().toLocaleDateString('en-CA'));
  const [departTime, setDepartTime] = useState<string>('08:50');
  const [selectedJourneyId, setSelectedJourneyId] = useState<string | null>(null);

  useEffect(() => {
    setFromId(preset.fromId);
    setToId(preset.toId);
    setSelectedJourneyId(null);
  }, [preset.fromId, preset.toId]);

  const departSec = useMemo(() => {
    const [h, m] = departTime.split(':').map(Number);
    return ((h || 0) * 60 + (m || 0)) * 60;
  }, [departTime]);

  const journeys = useMemo(
    () =>
      planRaptorJourneys({
        dataset,
        originStopId: fromId,
        destStopId: toId,
        travelDate,
        departSec,
      }),
    [dataset, fromId, toId, travelDate, departSec]
  );

  const activeJourney = useMemo(
    () => journeys.find((j) => j.id === selectedJourneyId) || journeys[0] || null,
    [journeys, selectedJourneyId]
  );

  const originStop = dataset.stops.find((s) => s.stop_id === fromId);
  const mapCenter: LatLngTuple = originStop ? [originStop.stop_lat, originStop.stop_lon] : [26.48, 80.3];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#303846]">RAPTOR Journey Planner</h1>
        <p className="text-sm text-[#7C8796] mt-1">
          Calendar-aware, multi-transfer public transport routing using actual GTFS trips and stop times.
        </p>
      </div>

      <div className="neu-raised p-5 sm:p-6 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-3 items-end">
          <StopAutocomplete
            id="plan-from"
            label="From (Origin Stop)"
            placeholder="Search origin stop…"
            stops={dataset.stops}
            selectedStopId={fromId}
            onSelectStop={(s) => setFromId(s?.stop_id || '')}
          />
          <div className="flex justify-center pb-1">
            <button
              type="button"
              aria-label="Swap origin and destination"
              onClick={() => {
                setFromId(toId);
                setToId(fromId);
              }}
              className="w-10 h-10 neu-btn-circle flex items-center justify-center text-[#4776E6]"
            >
              <ArrowLeftRight className="w-4 h-4" />
            </button>
          </div>
          <StopAutocomplete
            id="plan-to"
            label="To (Destination Stop)"
            placeholder="Search destination stop…"
            stops={dataset.stops}
            selectedStopId={toId}
            onSelectStop={(s) => setToId(s?.stop_id || '')}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <div className="flex items-center gap-2 neu-inset-sm px-3 py-2">
            <Calendar className="w-4 h-4 text-[#7C8796]" />
            <input
              aria-label="Travel date"
              type="date"
              value={travelDate}
              onChange={(e) => setTravelDate(e.target.value)}
              className="bg-transparent border-none outline-none text-xs font-mono-num text-[#303846]"
            />
          </div>
          <div className="flex items-center gap-2 neu-inset-sm px-3 py-2">
            <Clock className="w-4 h-4 text-[#7C8796]" />
            <input
              aria-label="Departure time"
              type="time"
              value={departTime}
              onChange={(e) => setDepartTime(e.target.value)}
              className="bg-transparent border-none outline-none text-xs font-mono-num text-[#303846]"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-4">
          <div className="text-xs font-bold uppercase tracking-wider text-[#7C8796]">
            {journeys.length} Valid Itinerary{journeys.length === 1 ? '' : ' Options'} on {travelDate}
          </div>

          {!fromId || !toId ? (
            <div className="neu-raised p-6 text-center text-xs text-[#7C8796]">
              Select both an origin and a destination stop from the autocomplete list.
            </div>
          ) : journeys.length === 0 ? (
            <div className="neu-raised p-6 text-center space-y-2">
              <AlertTriangle className="w-7 h-7 text-[#D99B43] mx-auto" />
              <div className="font-bold text-sm text-[#303846]">No Scheduled Departure Found</div>
              <p className="text-xs text-[#7C8796]">
                No active GTFS trips connect these stops in this direction after {departTime} on{' '}
                {travelDate}.
              </p>
            </div>
          ) : (
            journeys.map((j) => {
              const isSelected = activeJourney?.id === j.id;
              return (
                <div
                  key={j.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  onClick={() => setSelectedJourneyId(j.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedJourneyId(j.id);
                    }
                  }}
                  className={`p-5 cursor-pointer transition-all ${
                    isSelected ? 'neu-inset' : 'neu-raised hover:translate-y-[-2px]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-mono-num text-base font-bold text-[#303846]">
                      {j.departureTime} → {j.arrivalTime}
                    </div>
                    <span className="font-mono-num text-sm font-bold text-[#4776E6]">
                      {j.totalDurationMin} min
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 mt-2.5">
                    {j.legs.map((leg, idx) =>
                      leg.type === 'BUS' ? (
                        <span
                          key={idx}
                          className="font-mono-num text-xs font-bold px-2.5 py-1 rounded-lg text-white"
                          style={{ backgroundColor: leg.route.route_color }}
                        >
                          {leg.route.route_short_name}
                        </span>
                      ) : (
                        <span
                          key={idx}
                          className="neu-raised-xs px-2 py-0.5 text-[11px] font-semibold text-[#7C8796] inline-flex items-center gap-1"
                        >
                          <Footprints className="w-3 h-3" /> {leg.distanceMeters}m
                        </span>
                      )
                    )}
                    <span className="text-xs text-[#7C8796] ml-auto font-semibold">
                      {j.transfers === 0 ? 'Direct' : `${j.transfers} Transfer${j.transfers > 1 ? 's' : ''}`}
                    </span>
                  </div>

                  <div className="mt-3 pt-3 border-t border-[#d5dae0] space-y-2 text-xs">
                    {j.legs.map((leg, idx) =>
                      leg.type === 'BUS' ? (
                        <div key={idx} className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold text-[#303846]">
                              Board {leg.route.route_short_name} at {leg.fromStop.stop_name} ({leg.departureTime})
                            </div>
                            <div className="text-[#7C8796]">
                              Alight at {leg.toStop.stop_name} ({leg.arrivalTime} • {leg.durationMin} min)
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenTracker(leg.route.route_id);
                            }}
                            className="neu-btn px-2.5 py-1 text-[11px] font-bold text-[#4776E6] shrink-0"
                          >
                            Timetable
                          </button>
                        </div>
                      ) : (
                        <div key={idx} className="text-[#7C8796] italic">
                          Walk {leg.distanceMeters}m ({leg.durationMin} min) to {leg.toStop.stop_name}
                        </div>
                      )
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          <IndiaBusMap
            center={mapCenter}
            zoom={12}
            heightClass="h-[520px]"
            dataset={dataset}
            highlightedJourney={activeJourney}
            showRoutes={false}
            showStops={false}
          />
        </div>
      </div>
    </div>
  );
}

function BusRoutesPage({
  cities,
  dataset,
  onOpenTracker,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  onOpenTracker: (routeId: string) => void;
}) {
  const [cityFilter, setCityFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return dataset.routes.filter((r) => {
      if (cityFilter !== 'all' && r.cityId !== cityFilter) return false;
      if (
        q &&
        !r.route_short_name.toLowerCase().includes(q) &&
        !r.route_long_name.toLowerCase().includes(q) &&
        !r.operator.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [dataset.routes, cityFilter, searchQuery]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#303846]">Bus Route Explorer</h1>
        <p className="text-sm text-[#7C8796] mt-1">
          Routes derived strictly from loaded GTFS trips and stop sequences.
        </p>
      </div>

      <div className="neu-raised p-4 flex flex-wrap items-center gap-3">
        <input
          aria-label="Search routes"
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search route number or name…"
          className="neu-input flex-1 min-w-[220px] px-4 py-2.5 text-sm"
        />
        <select
          aria-label="Filter by city"
          value={cityFilter}
          onChange={(e) => setCityFilter(e.target.value)}
          className="neu-input px-4 py-2.5 text-sm font-semibold"
        >
          <option value="all">All Cities</option>
          {cities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filtered.map((rt) => {
          const tripCount = dataset.trips.filter((t) => t.route_id === rt.route_id).length;
          return (
            <div key={rt.route_id} className="neu-raised p-5 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="font-mono-num text-sm font-bold px-3 py-1 rounded-xl text-white"
                    style={{ backgroundColor: rt.route_color }}
                  >
                    {rt.route_short_name}
                  </span>
                  <StatusBadge status={rt.status} verification={rt.verificationStatus} />
                </div>
                <h3 className="text-base font-bold text-[#303846] mt-3">{rt.route_long_name}</h3>
                <p className="text-xs text-[#7C8796] mt-1">
                  {rt.operator} • {tripCount} scheduled trip{tripCount === 1 ? '' : 's'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenTracker(rt.route_id)}
                className="neu-btn-primary w-full py-2 text-xs"
              >
                View Corridor &amp; Timetable
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function NearbyStopsPage({
  cities,
  dataset,
  onOpenTracker,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  onOpenTracker: (routeId: string) => void;
}) {
  const [selectedPresetCity, setSelectedPresetCity] = useState<string>('kanpur');
  const [userLoc, setUserLoc] = useState<UserLocation>({
    lat: 26.4539,
    lng: 80.351,
    label: 'Kanpur Central',
  });
  const [radiusMeters, setRadiusMeters] = useState<number>(2000);
  const [geoStatus, setGeoStatus] = useState<string>('');

  const handleRequestGeolocation = () => {
    if (!navigator.geolocation) {
      setGeoStatus('Geolocation is not supported by your browser.');
      return;
    }
    setGeoStatus('Requesting location…');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setSelectedPresetCity('');
        setUserLoc({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: 'Your Live Browser Location',
        });
        setGeoStatus('Location updated.');
      },
      (err) => {
        if (err.code === 1) setGeoStatus('Location permission denied. Select a city center preset.');
        else if (err.code === 2) setGeoStatus('Location unavailable from device sensors.');
        else if (err.code === 3) setGeoStatus('Location request timed out. Try again.');
        else setGeoStatus('Unable to retrieve location.');
      },
      { timeout: 10000 }
    );
  };

  const allSortedStops = useMemo(
    () =>
      dataset.stops
        .map((s) => ({
          ...s,
          distanceMeters: Math.round(haversineMeters(userLoc.lat, userLoc.lng, s.stop_lat, s.stop_lon)),
        }))
        .sort((a, b) => a.distanceMeters - b.distanceMeters),
    [dataset.stops, userLoc]
  );

  const nearbyStops = useMemo(
    () => allSortedStops.filter((s) => s.distanceMeters <= radiusMeters),
    [allSortedStops, radiusMeters]
  );

  const nearestStop = allSortedStops[0] || null;
  const nearestIsFar = nearestStop && nearestStop.distanceMeters > 5000;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#303846]">Nearby Bus Stops</h1>
        <p className="text-sm text-[#7C8796] mt-1">
          Find stops within walking distance from your location or any city center.
        </p>
      </div>

      <div className="neu-raised p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" onClick={handleRequestGeolocation} className="neu-btn-primary px-4 py-2.5 text-xs flex items-center gap-2">
            <LocateFixed className="w-4 h-4" />
            <span>Use My Location</span>
          </button>

          <select
            aria-label="Select city center preset"
            value={selectedPresetCity}
            onChange={(e) => {
              const cid = e.target.value;
              setSelectedPresetCity(cid);
              const c = cities.find((x) => x.id === cid);
              if (c) {
                setUserLoc({ lat: c.center[0], lng: c.center[1], label: `${c.name} Center` });
                setGeoStatus('');
              }
            }}
            className="neu-input px-4 py-2.5 text-xs font-semibold"
          >
            {selectedPresetCity === '' && <option value="">Using Browser Geolocation</option>}
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                Pick City: {c.name}
              </option>
            ))}
          </select>

          {geoStatus && <span className="text-xs text-[#7C8796]">{geoStatus}</span>}
        </div>

        <div role="group" aria-label="Search radius" className="neu-inset-sm p-1.5 inline-flex items-center gap-1 self-start">
          {[500, 1000, 2000, 5000].map((r) => (
            <button
              type="button"
              key={r}
              aria-pressed={radiusMeters === r}
              onClick={() => setRadiusMeters(r)}
              className={`px-3 py-1.5 text-xs font-mono-num font-bold border-none cursor-pointer ${
                radiusMeters === r ? 'neu-raised-xs text-[#4776E6]' : 'bg-transparent text-[#7C8796]'
              }`}
            >
              {r < 1000 ? `${r}m` : `${r / 1000}km`}
            </button>
          ))}
        </div>
      </div>

      {nearestIsFar && (
        <div role="alert" className="neu-raised-sm p-4 flex items-center gap-3 text-xs text-[#D99B43] font-semibold">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            The nearest loaded stop ({nearestStop.stop_name}) is {(nearestStop.distanceMeters / 1000).toFixed(1)} km away.
            Import a GTFS dataset for your city in Admin for local coverage.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3.5 max-h-[520px] overflow-y-auto pr-1">
          <div className="text-xs font-bold uppercase tracking-wider text-[#7C8796]">
            {nearbyStops.length} Stops within {radiusMeters < 1000 ? `${radiusMeters}m` : `${radiusMeters / 1000}km`}
          </div>

          {nearbyStops.length === 0 ? (
            <div className="neu-raised p-6 text-center text-sm text-[#7C8796]">
              No loaded stops found within this radius of {userLoc.label}.
            </div>
          ) : (
            nearbyStops.map((st) => {
              const servingTripIds = new Set(
                dataset.stopTimes.filter((x) => x.stop_id === st.stop_id).map((x) => x.trip_id)
              );
              const servingRouteIds = new Set(
                dataset.trips.filter((t) => servingTripIds.has(t.trip_id)).map((t) => t.route_id)
              );
              const servingRoutes = dataset.routes.filter((r) => servingRouteIds.has(r.route_id));

              return (
                <div key={st.stop_id} className="neu-raised p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-bold text-sm text-[#303846]">{st.stop_name}</div>
                    <span className="neu-inset-sm px-2.5 py-1 font-mono-num text-xs font-bold text-[#4776E6]">
                      {st.distanceMeters < 1000 ? `${st.distanceMeters} m` : `${(st.distanceMeters / 1000).toFixed(2)} km`}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {servingRoutes.map((rt) => (
                      <button
                        type="button"
                        key={rt.route_id}
                        onClick={() => onOpenTracker(rt.route_id)}
                        className="neu-btn px-2.5 py-1 text-[11px] font-mono-num font-bold text-[#4776E6]"
                      >
                        {rt.route_short_name}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          <IndiaBusMap
            center={[userLoc.lat, userLoc.lng]}
            zoom={radiusMeters <= 1000 ? 14 : 13}
            heightClass="h-[520px]"
            dataset={dataset}
            stops={nearbyStops}
            userLocation={userLoc}
            radiusMeters={radiusMeters}
            showRoutes={false}
          />
        </div>
      </div>
    </div>
  );
}

function CitiesRegistryPage({
  cities,
  dataset,
  onOpenCityMap,
}: {
  cities: CityRecord[];
  dataset: GtfsDataset;
  onOpenCityMap: (city: CityRecord) => void;
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#303846]">
          Indian Transit Data Source Registry
        </h1>
        <p className="text-sm text-[#7C8796] mt-1">
          Transparent provenance, verification status, and actual loaded record counts.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {cities.map((city) => {
          const cityRoutes = dataset.routes.filter((r) => r.cityId === city.id).length;
          const cityStops = dataset.stops.filter((s) => s.cityId === city.id).length;
          const safeSourceUrl = sanitizeHttpUrl(city.sourceUrl);

          return (
            <div key={city.id} className="neu-raised p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-[#303846]">{city.name}</h2>
                    <p className="text-xs text-[#7C8796]">{city.state}</p>
                  </div>
                  <StatusBadge status={city.status} verification={city.verificationStatus} />
                </div>

                <div className="neu-inset-sm p-3.5 text-xs space-y-1.5">
                  <div><span className="text-[#7C8796]">Operator: </span><strong className="text-[#303846]">{city.operator}</strong></div>
                  <div><span className="text-[#7C8796]">Dataset Type: </span><span className="text-[#303846]">{city.datasetType}</span></div>
                  <div><span className="text-[#7C8796]">License: </span><span className="text-[#303846]">{city.license}</span></div>
                  <div><span className="text-[#7C8796]">Freshness: </span><span className="text-[#303846]">{city.dataFreshness}</span></div>
                  <div>
                    <span className="text-[#7C8796]">Last Import: </span>
                    <span className="font-mono-num text-[#303846]">{city.lastSuccessfulImport || 'Not imported'}</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="font-mono-num text-xs text-[#7C8796]">
                  {cityRoutes} loaded routes • {cityStops} loaded stops
                </div>
                <div className="flex items-center gap-2">
                  {safeSourceUrl && (
                    <a
                      href={safeSourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="neu-btn px-3 py-1.5 text-xs font-semibold text-[#7C8796] inline-flex items-center gap-1 no-underline"
                    >
                      <span>Source</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                  <button type="button" onClick={() => onOpenCityMap(city)} className="neu-btn-primary px-3.5 py-1.5 text-xs">
                    View Map
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function IndividualTrackerPage({
  route,
  dataset,
  liveVehicles,
  onBack,
}: {
  route: GtfsRoute | undefined;
  dataset: GtfsDataset;
  liveVehicles: LiveVehicleObservation[];
  onBack: () => void;
}) {
  const routeTrips = useMemo(
    () => (route ? dataset.trips.filter((t) => t.route_id === route.route_id) : []),
    [route, dataset.trips]
  );

  const [selectedTripId, setSelectedTripId] = useState<string>(routeTrips[0]?.trip_id || '');

  useEffect(() => {
    setSelectedTripId(routeTrips[0]?.trip_id || '');
  }, [route?.route_id, routeTrips]);

  const orderedStopTimes = useMemo(
    () =>
      dataset.stopTimes
        .filter((st) => st.trip_id === selectedTripId)
        .sort((a, b) => a.stop_sequence - b.stop_sequence),
    [dataset.stopTimes, selectedTripId]
  );

  if (!route) return null;

  const stopsMap = new Map(dataset.stops.map((s) => [s.stop_id, s]));
  const routeStops = orderedStopTimes
    .map((st) => stopsMap.get(st.stop_id))
    .filter((s): s is GtfsStop => Boolean(s));
  const firstStop = routeStops[0];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="neu-btn px-4 py-2 text-xs font-bold text-[#303846] inline-flex items-center gap-1.5">
          <ArrowLeft className="w-4 h-4" /> Back to Routes
        </button>
        <StatusBadge status={route.status} verification={route.verificationStatus} />
      </div>

      <div className="neu-raised p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div
            className="w-14 h-14 rounded-2xl flex items-center justify-center font-mono-num text-lg font-extrabold text-white shadow-md"
            style={{ backgroundColor: route.route_color }}
          >
            {route.route_short_name}
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-[#303846]">{route.route_long_name}</h1>
            <p className="text-xs sm:text-sm text-[#7C8796]">{route.operator}</p>
          </div>
        </div>

        <div className="neu-inset-sm px-4 py-3 text-xs space-y-1">
          <div className="font-bold text-[#D99B43] flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>No Live GPS Observations — Static Timetable Only</span>
          </div>
          <div className="text-[#7C8796]">Showing actual GTFS stop sequence &amp; scheduled times.</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 neu-raised p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-[#303846]">Trip Timetable</h2>
            {routeTrips.length > 1 && (
              <select
                aria-label="Select trip"
                value={selectedTripId}
                onChange={(e) => setSelectedTripId(e.target.value)}
                className="neu-input px-3 py-1.5 text-xs font-mono-num"
              >
                {routeTrips.map((t) => (
                  <option key={t.trip_id} value={t.trip_id}>
                    {t.trip_id} {t.direction_id === 1 ? '(Rev)' : '(Fwd)'}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-3">
            {orderedStopTimes.map((st, idx) => {
              const stop = stopsMap.get(st.stop_id);
              return (
                <div key={`${st.trip_id}-${st.stop_sequence}`} className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="w-6 h-6 neu-raised-xs flex items-center justify-center font-mono-num text-[11px] font-bold text-[#4776E6]">
                      {idx + 1}
                    </span>
                    <span className="text-sm font-semibold text-[#303846]">
                      {stop?.stop_name || st.stop_id}
                    </span>
                  </div>
                  <span className="font-mono-num text-xs font-semibold text-[#7C8796]">
                    {formatSecToHhMm(st.departure_sec)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7">
          <IndiaBusMap
            center={firstStop ? [firstStop.stop_lat, firstStop.stop_lon] : [26.48, 80.3]}
            zoom={12}
            heightClass="h-[460px]"
            dataset={dataset}
            routes={[route]}
            stops={routeStops}
            liveVehicles={liveVehicles.filter((v) => v.routeId === route.route_id)}
            selectedRouteId={route.route_id}
          />
        </div>
      </div>
    </div>
  );
}

function AboutPage() {
  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      <div className="neu-raised p-7 sm:p-9 space-y-4">
        <h1 className="text-3xl font-extrabold text-[#303846]">About IndiaBus</h1>
        <p className="text-sm sm:text-base text-[#7C8796] leading-relaxed">
          IndiaBus is an open-standards public transportation discovery and RAPTOR journey-planning
          platform for Indian cities. It strictly separates static GTFS timetables from genuine
          GTFS-Realtime GPS telemetry.
        </p>
      </div>
    </div>
  );
}

/* ============================================================================
 * 9. ADMIN DASHBOARD (GTFS ZIP IMPORTER WITH PREVIEW + VALIDATED CITY FORM)
 * ============================================================================ */

function AdminDashboardPage({
  cities,
  setCities,
  setDataset,
  importLogs,
  setImportLogs,
}: {
  cities: CityRecord[];
  setCities: React.Dispatch<React.SetStateAction<CityRecord[]>>;
  dataset: GtfsDataset;
  setDataset: React.Dispatch<React.SetStateAction<GtfsDataset>>;
  importLogs: ImportLogEntry[];
  setImportLogs: React.Dispatch<React.SetStateAction<ImportLogEntry[]>>;
}) {
  const [localSandboxUnlocked, setLocalSandboxUnlocked] = useState<boolean>(false);

  const [targetCityId, setTargetCityId] = useState<string>('kanpur');
  const [preview, setPreview] = useState<GtfsImportPreview | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);

  const [newCityName, setNewCityName] = useState<string>('');
  const [newState, setNewState] = useState<string>('');
  const [newOperator, setNewOperator] = useState<string>('');
  const [newSourceUrl, setNewSourceUrl] = useState<string>('https://data.gov.in/');
  const [newLat, setNewLat] = useState<string>('');
  const [newLng, setNewLng] = useState<string>('');
  const [cityFormError, setCityFormError] = useState<string | null>(null);

  const [rtEndpoint, setRtEndpoint] = useState<string>('https://otd.delhi.gov.in/api/realtime/VehiclePositions.pb');
  const [rtStatus, setRtStatus] = useState<{ state: 'loading' | 'ok' | 'error'; msg: string } | null>(null);

  const addLog = (source: string, status: 'SUCCESS' | 'ERROR', message: string) => {
    const now = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    setImportLogs((prev) => [{ id: `log-${Date.now()}`, time: now, source, status, message }, ...prev]);
  };

  const handleZipSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setZipError(null);
    setPreview(null);
    try {
      const files = await extractGtfsZip(file);
      const city = cities.find((c) => c.id === targetCityId);
      const result = parseAndValidateGtfs(files, targetCityId, city?.operator || 'GTFS Operator');
      setPreview(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to extract GTFS ZIP archive.';
      setZipError(msg);
      addLog('GTFS ZIP Importer', 'ERROR', msg);
    }
  };

  const handleCommitPreview = () => {
    if (!preview || !preview.canCommit || !localSandboxUnlocked) return;
    setDataset((prev) => mergeCityDataset(prev, preview.dataset, targetCityId));
    const today = new Date().toLocaleDateString('en-CA');
    setCities((prev) =>
      prev.map((c) =>
        c.id === targetCityId
          ? {
              ...c,
              status: DATA_STATUS.SCHEDULED,
              verificationStatus: 'UNVERIFIED',
              lastSuccessfulImport: today,
              dataFreshness: `Imported on ${today}`,
              isImportedDataset: true,
            }
          : c
      )
    );
    addLog(
      'GTFS ZIP Importer',
      'SUCCESS',
      `Committed ${preview.summary.stops} stops, ${preview.summary.routes} routes, ${preview.summary.trips} trips into "${targetCityId}".`
    );
    setPreview(null);
  };

  const handleAddCity = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!localSandboxUnlocked) return;
    const name = newCityName.trim();
    const op = newOperator.trim();
    const lat = newLat.trim() ? Number(newLat) : NaN;
    const lng = newLng.trim() ? Number(newLng) : NaN;

    if (!name || !op) {
      setCityFormError('City name and transport operator are required.');
      return;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setCityFormError('Valid latitude (-90..90) and longitude (-180..180) are required.');
      return;
    }
    const safeUrl = sanitizeHttpUrl(newSourceUrl);
    if (!safeUrl) {
      setCityFormError('Source URL must be a valid http:// or https:// URL.');
      return;
    }
    const id = name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
    if (cities.some((c) => c.id === id)) {
      setCityFormError(`City ID "${id}" already exists in the registry.`);
      return;
    }

    setCityFormError(null);
    setCities((prev) => [
      ...prev,
      {
        id,
        name,
        state: newState.trim() || 'India',
        operator: op,
        sourceUrl: safeUrl,
        datasetType: 'Admin Registered Feed (Local Sandbox)',
        coverage: `${name} Municipal Area`,
        license: 'Public Transit Portal',
        status: DATA_STATUS.NO_DATA,
        verificationStatus: 'UNVERIFIED',
        lastVerifiedDate: null,
        lastSuccessfulImport: null,
        dataFreshness: 'No dataset imported yet',
        isImportedDataset: false,
        center: [lat, lng],
        zoom: 12,
      },
    ]);
    addLog('Registry', 'SUCCESS', `Registered city "${name}" (${lat.toFixed(4)}, ${lng.toFixed(4)}).`);
    setNewCityName('');
    setNewState('');
    setNewOperator('');
    setNewLat('');
    setNewLng('');
  };

  const handleReachabilityTest = async () => {
    if (!localSandboxUnlocked) return;
    const safeUrl = sanitizeHttpUrl(rtEndpoint);
    if (!safeUrl) {
      setRtStatus({ state: 'error', msg: 'Invalid URL. Only http:// and https:// endpoints are allowed.' });
      return;
    }
    setRtStatus({ state: 'loading', msg: 'Running HTTP reachability check…' });
    try {
      const res = await fetch(safeUrl, { method: 'HEAD' });
      if (res.ok) {
        setRtStatus({
          state: 'ok',
          msg: `HTTP ${res.status} reachable. Note: HTTP 200 does NOT validate GTFS-RT protobuf content; backend decoding is required.`,
        });
      } else {
        setRtStatus({ state: 'error', msg: `HTTP ${res.status} — API key or backend proxy required.` });
      }
    } catch {
      setRtStatus({
        state: 'error',
        msg: 'Blocked by CORS or network policy. Genuine GTFS-RT ingestion requires a backend poller.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-[#303846]">Admin &amp; GTFS Data Pipeline</h1>
        <p className="text-sm text-[#7C8796] mt-1">
          Upload standard GTFS ZIP archives, inspect validation previews, and register cities.
        </p>
      </div>

      <div className="neu-raised p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 neu-inset-sm flex items-center justify-center text-[#D85B66] shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div className="text-xs sm:text-sm space-y-1">
            <div className="font-bold text-[#303846]">
              {localSandboxUnlocked
                ? 'Local Ephemeral Sandbox Mode Active'
                : 'Admin Mutations Locked — Backend Authentication Required'}
            </div>
            <p className="text-[#7C8796]">
              Production mutations require backend authentication (FastAPI + PostgreSQL/PostGIS).
              Unlock local sandbox mode to test GTFS ZIP imports in-browser.
            </p>
          </div>
        </div>
        <button type="button" onClick={() => setLocalSandboxUnlocked((v) => !v)} className="neu-btn-primary px-4 py-2.5 text-xs shrink-0">
          {localSandboxUnlocked ? 'Lock Admin Controls' : 'Unlock Local Sandbox'}
        </button>
      </div>

      <fieldset disabled={!localSandboxUnlocked} className="border-none p-0 m-0 space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="neu-raised p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Upload className="w-5 h-5 text-[#4776E6]" />
              <h2 className="text-lg font-bold text-[#303846]">GTFS ZIP Importer (10-File Spec)</h2>
            </div>

            <div>
              <label htmlFor="admin-city" className="block text-xs font-bold text-[#7C8796] mb-1">
                Target City
              </label>
              <select
                id="admin-city"
                value={targetCityId}
                onChange={(e) => {
                  setTargetCityId(e.target.value);
                  setPreview(null);
                }}
                className="neu-input w-full px-3.5 py-2.5 text-sm font-semibold"
              >
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.operator})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="gtfs-zip-input" className="block text-xs font-bold text-[#7C8796] mb-1">
                Upload GTFS .zip (stops, routes, trips, stop_times, calendar, shapes, transfers…)
              </label>
              <input
                id="gtfs-zip-input"
                type="file"
                accept=".zip"
                onChange={handleZipSelect}
                className="neu-input w-full p-3 text-xs"
              />
            </div>

            {zipError && (
              <p role="alert" className="text-xs font-semibold text-[#D85B66]">
                {zipError}
              </p>
            )}

            {preview && (
              <div className="neu-inset-sm p-4 space-y-3 text-xs">
                <div className="font-bold text-[#303846] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#32A879]" />
                  <span>Import Preview (Review Before Committing)</span>
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono-num text-[#303846]">
                  <div>Stops: {preview.summary.stops}</div>
                  <div>Routes: {preview.summary.routes}</div>
                  <div>Trips: {preview.summary.trips}</div>
                  <div>Stop Times: {preview.summary.stopTimes}</div>
                  <div>Calendars: {preview.summary.calendars}</div>
                  <div>Shapes: {preview.summary.shapes}</div>
                </div>
                {preview.rejections.length > 0 && (
                  <div className="text-[#D85B66] max-h-28 overflow-y-auto space-y-1">
                    <div className="font-bold">{preview.rejections.length} Rejected Row(s):</div>
                    {preview.rejections.slice(0, 10).map((rej, i) => (
                      <div key={i}>
                        [{rej.file} row {rej.row}] {rej.reason}
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  disabled={!preview.canCommit}
                  onClick={handleCommitPreview}
                  className="neu-btn-primary w-full py-2 text-xs"
                >
                  Confirm &amp; Commit Dataset
                </button>
              </div>
            )}
          </div>

          <div className="space-y-6">
            <form onSubmit={handleAddCity} className="neu-raised p-6 space-y-3">
              <div className="flex items-center gap-2.5">
                <Building2 className="w-5 h-5 text-[#4776E6]" />
                <h2 className="text-lg font-bold text-[#303846]">Register New City</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input type="text" value={newCityName} onChange={(e) => setNewCityName(e.target.value)} placeholder="City Name" className="neu-input px-3.5 py-2.5 text-sm" />
                <input type="text" value={newState} onChange={(e) => setNewState(e.target.value)} placeholder="State" className="neu-input px-3.5 py-2.5 text-sm" />
              </div>
              <input type="text" value={newOperator} onChange={(e) => setNewOperator(e.target.value)} placeholder="Transport Operator" className="neu-input w-full px-3.5 py-2.5 text-sm" />
              <div className="grid grid-cols-2 gap-3">
                <input type="number" step="any" value={newLat} onChange={(e) => setNewLat(e.target.value)} placeholder="Latitude (e.g., 23.0225)" className="neu-input px-3.5 py-2.5 text-sm font-mono-num" />
                <input type="number" step="any" value={newLng} onChange={(e) => setNewLng(e.target.value)} placeholder="Longitude (e.g., 72.5714)" className="neu-input px-3.5 py-2.5 text-sm font-mono-num" />
              </div>
              <input type="url" value={newSourceUrl} onChange={(e) => setNewSourceUrl(e.target.value)} placeholder="Source URL (https://…)" className="neu-input w-full px-3.5 py-2.5 text-sm" />
              {cityFormError && <p role="alert" className="text-xs font-semibold text-[#D85B66]">{cityFormError}</p>}
              <button type="submit" className="neu-btn-primary w-full py-2.5 text-sm">Add to Registry</button>
            </form>

            <div className="neu-raised p-6 space-y-3">
              <div className="flex items-center gap-2.5">
                <Activity className="w-5 h-5 text-[#D99B43]" />
                <h2 className="text-base font-bold text-[#303846]">Endpoint Reachability Test (Not Live GPS)</h2>
              </div>
              <input aria-label="Endpoint URL" type="url" value={rtEndpoint} onChange={(e) => setRtEndpoint(e.target.value)} className="neu-input w-full px-3.5 py-2.5 text-xs font-mono-num" />
              <button type="button" onClick={handleReachabilityTest} className="neu-btn w-full py-2.5 text-xs font-bold text-[#4776E6]">
                Test HTTP Reachability
              </button>
              {rtStatus && (
                <div role="status" className="neu-inset-sm p-3 text-xs font-medium" style={{ color: rtStatus.state === 'ok' ? '#32A879' : rtStatus.state === 'error' ? '#D85B66' : '#7C8796' }}>
                  {rtStatus.msg}
                </div>
              )}
            </div>
          </div>
        </div>
      </fieldset>

      <div className="neu-raised p-6 space-y-3">
        <h2 className="text-lg font-bold text-[#303846]">Dataset Import &amp; Validation Logs</h2>
        <div className="neu-inset p-4 space-y-2 max-h-[220px] overflow-y-auto">
          {importLogs.map((log) => (
            <div key={log.id} className="text-xs py-1.5 border-b border-[#d5dae0] last:border-none flex flex-wrap gap-2">
              <span className="font-mono-num text-[#7C8796]">{log.time}</span>
              <span className="font-bold" style={{ color: log.status === 'SUCCESS' ? '#32A879' : '#D85B66' }}>
                [{log.status}]
              </span>
              <span className="font-bold text-[#303846]">{log.source}:</span>
              <span className="text-[#7C8796]">{log.message}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}