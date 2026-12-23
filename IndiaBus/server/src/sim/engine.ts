import { formatHHMMWithDayOffset } from './kanpurProvider.js';
import {
  MAJOR_CITY_SET,
  SIMULATED_DISCLAIMER,
  SIMULATED_TRACKING_STATUS,
  type RawSimBus,
  type SimBusDetail,
  type SimBusType,
  type SimDataset,
  type SimDirectionalStop,
  type SimRoute,
  type SimSearchMatch,
  type SimServerTime,
  type SimStopTimeEntry,
  type SimUpcomingTrip,
  type SimVehicleFilter,
  type SimVehiclePosition,
} from './types.js';

export const MAX_CORRIDOR_KM = 15;
const KM_PER_DEG_LAT = 111.32;
const SHIFTS = [0, -1440, 1440] as const;

const istFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * Always resolves current time-of-day in Asia/Kolkata (IST), independent of machine TZ.
 * Includes fractional seconds so map markers interpolate smoothly between polls.
 */
export function getIstTimeInfo(clock: Date | number = Date.now()): SimServerTime {
  const ms = clock instanceof Date ? clock.getTime() : clock;
  const date = new Date(ms);
  const parts = istFormatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = Number(map.hour) % 24;
  const minute = Number(map.minute);
  const second = Number(map.second);
  const subMs = ((ms % 1000) + 1000) % 1000;
  const minutesOfDay = hour * 60 + minute + (second + subMs / 1000) / 60;
  const ist = `${map.year}-${map.month}-${map.day} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')} IST`;
  return {
    iso: date.toISOString(),
    ist,
    minutesOfDay,
    timezone: 'Asia/Kolkata',
  };
}

export function approxDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const refLatRad = ((lat1 + lat2) / 2) * (Math.PI / 180);
  const dx = (lon2 - lon1) * Math.cos(refLatRad) * KM_PER_DEG_LAT;
  const dy = (lat2 - lat1) * KM_PER_DEG_LAT;
  return Math.hypot(dx, dy);
}

export function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const phi1 = lat1 * toRad;
  const phi2 = lat2 * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const y = Math.sin(dLon) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/**
 * Returns directional stop sequence with decimal offsets after applying:
 *   reverse raw offset = totalBaseMin - forward offset
 *   offsetMin = rawOffset * factor
 */
export function buildDirectionalStops(
  route: SimRoute,
  direction: 0 | 1,
  factor: number
): SimDirectionalStop[] {
  const ordered = direction === 0 ? route.stops : [...route.stops].reverse();
  const out: SimDirectionalStop[] = [];
  let cumDistKm = 0;

  for (let i = 0; i < ordered.length; i++) {
    const s = ordered[i];
    if (i > 0) {
      const prev = ordered[i - 1];
      cumDistKm += approxDistanceKm(prev.lat, prev.lon, s.lat, s.lon);
    }
    const baseOffsetMin = direction === 0 ? s.base_offset_min : route.totalBaseMin - s.base_offset_min;
    const offsetMin = baseOffsetMin * factor;
    out.push({
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      baseOffsetMin,
      offsetMin,
      cumDistKm,
      isMajorCity: MAJOR_CITY_SET.has(s.name),
    });
  }
  return out;
}

export interface EvaluatedTripState {
  running: boolean;
  shift: number;
  elapsedMin: number;
  clampedElapsedMin: number;
  unroundedDurationMin: number;
  lat: number;
  lon: number;
  bearing: number;
  prevStop: string;
  nextStop: string;
  segmentIndex: number;
  segmentFraction: number;
  minutesToNextExact: number;
  progress: number;
  cumDistKm: number;
  directionalStops: SimDirectionalStop[];
}

export function evaluateTripAtMinutes(
  bus: RawSimBus,
  route: SimRoute,
  factor: number,
  nowMin: number
): EvaluatedTripState | null {
  let matchedShift: number | null = null;
  let elapsedMin = 0;

  for (const shift of SHIFTS) {
    const e = nowMin + shift - bus.depart_min;
    if (e >= 0 && e <= bus.duration_min) {
      matchedShift = shift;
      elapsedMin = e;
      break;
    }
  }
  if (matchedShift === null) return null;

  const directionalStops = buildDirectionalStops(route, bus.direction, factor);
  const unroundedDurationMin = route.totalBaseMin * factor;
  // Clamp interpolation to the unrounded duration so trips where Math.round rounded up (e.g. 199.5 -> 200)
  // sit cleanly at the destination stop without overshooting.
  const clampedElapsedMin = Math.min(Math.max(elapsedMin, 0), unroundedDurationMin);

  let segIdx = directionalStops.length - 2;
  for (let i = 0; i < directionalStops.length - 1; i++) {
    const a = directionalStops[i];
    const b = directionalStops[i + 1];
    if (clampedElapsedMin >= a.offsetMin && clampedElapsedMin <= b.offsetMin) {
      segIdx = i;
      break;
    }
  }

  const a = directionalStops[segIdx];
  const b = directionalStops[segIdx + 1];
  const segSpan = b.offsetMin - a.offsetMin;
  const segmentFraction = segSpan > 0 ? Math.min(Math.max((clampedElapsedMin - a.offsetMin) / segSpan, 0), 1) : 1;

  const lat = a.lat + (b.lat - a.lat) * segmentFraction;
  const lon = a.lon + (b.lon - a.lon) * segmentFraction;
  const bearing = computeBearingDeg(a.lat, a.lon, b.lat, b.lon);
  const minutesToNextExact = Math.max(0, b.offsetMin - clampedElapsedMin);
  const progress = unroundedDurationMin > 0 ? Math.min(Math.max(clampedElapsedMin / unroundedDurationMin, 0), 1) : 1;
  const cumDistKm = a.cumDistKm + (b.cumDistKm - a.cumDistKm) * segmentFraction;

  return {
    running: true,
    shift: matchedShift,
    elapsedMin,
    clampedElapsedMin,
    unroundedDurationMin,
    lat,
    lon,
    bearing,
    prevStop: a.name,
    nextStop: b.name,
    segmentIndex: segIdx,
    segmentFraction,
    minutesToNextExact,
    progress,
    cumDistKm,
    directionalStops,
  };
}

function normalizeTypeFilter(rawType?: string): SimBusType | null | 'INVALID' {
  if (!rawType || !rawType.trim()) return null;
  const lower = rawType.trim().toLowerCase();
  if (lower === 'all') return null;
  if (lower === 'j' || lower === 'janrath' || lower === 'ac') return 'J';
  if (lower === 'g' || lower === 'government' || lower === 'govt' || lower === 'upsrtc') return 'G';
  if (lower === 'p' || lower === 'private') return 'P';
  return 'INVALID';
}

function toVehiclePosition(
  bus: RawSimBus,
  route: SimRoute,
  dataset: SimDataset,
  state: EvaluatedTripState
): SimVehiclePosition {
  const upcomingStops = state.directionalStops
    .slice(state.segmentIndex + 1)
    .map((s) => s.name);

  return {
    serviceNo: bus.bus_no,
    bus_no: bus.bus_no,
    type: bus.type,
    typeLabel: dataset.types[bus.type],
    route_no: bus.route_no,
    routeName: route.name,
    viaStops: route.viaStops,
    direction: bus.direction,
    from: bus.from,
    to: bus.to,
    depart: bus.depart,
    depart_min: bus.depart_min,
    duration_min: bus.duration_min,
    arrive: bus.arrive,
    lat: Number(state.lat.toFixed(6)),
    lon: Number(state.lon.toFixed(6)),
    lng: Number(state.lon.toFixed(6)),
    bearing: Math.round(state.bearing),
    prevStop: state.prevStop,
    nextStop: state.nextStop,
    minutesToNext: Math.round(state.minutesToNextExact),
    minutesToNextExact: Number(state.minutesToNextExact.toFixed(2)),
    segmentFraction: Number(state.segmentFraction.toFixed(5)),
    progress: Number(state.progress.toFixed(4)),
    elapsedMin: Number(state.elapsedMin.toFixed(2)),
    remainingMin: Number(Math.max(0, bus.duration_min - state.elapsedMin).toFixed(2)),
    upcomingStops,
    trackingStatus: SIMULATED_TRACKING_STATUS,
    simulated: true,
    disclaimer: SIMULATED_DISCLAIMER,
  };
}

export function getRunningVehicles(
  dataset: SimDataset,
  clock: Date | number = Date.now(),
  filters: SimVehicleFilter = {}
): { vehicles: SimVehiclePosition[]; serverTime: SimServerTime; totalRunning: number; typeCounts: Record<SimBusType, number> } {
  const serverTime = getIstTimeInfo(clock);
  const typeFilter = normalizeTypeFilter(filters.type);
  if (typeFilter === 'INVALID') {
    throw new Error('Invalid type filter. Use J, G, P (or janrath, government, private).');
  }
  const routeFilter = filters.route?.trim() || '';
  const queryLower = filters.q?.trim().toLowerCase() || '';
  const reachingLower = filters.reaching?.trim().toLowerCase() || '';

  const allRunning: SimVehiclePosition[] = [];
  const typeCounts: Record<SimBusType, number> = { J: 0, G: 0, P: 0 };

  for (const bus of dataset.buses) {
    const route = dataset.routeMap.get(bus.route_no);
    if (!route) continue;
    const state = evaluateTripAtMinutes(bus, route, dataset.factors[bus.type], serverTime.minutesOfDay);
    if (!state) continue;

    typeCounts[bus.type] += 1;
    const pos = toVehiclePosition(bus, route, dataset, state);
    allRunning.push(pos);
  }

  const vehicles = allRunning.filter((v) => {
    if (typeFilter && v.type !== typeFilter) return false;
    if (routeFilter && v.route_no !== routeFilter) return false;
    if (reachingLower) {
      const reaches = v.upcomingStops.some((s) => s.toLowerCase() === reachingLower);
      if (!reaches) return false;
    }
    if (queryLower) {
      const hay = [
        v.bus_no,
        v.route_no,
        v.routeName,
        v.typeLabel,
        v.from,
        v.to,
        v.prevStop,
        v.nextStop,
        ...v.viaStops,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(queryLower)) return false;
    }
    return true;
  });

  return {
    vehicles,
    serverTime,
    totalRunning: allRunning.length,
    typeCounts,
  };
}

export function getBusDetail(
  dataset: SimDataset,
  busNo: string,
  clock: Date | number = Date.now()
): { detail: SimBusDetail; serverTime: SimServerTime } | null {
  const bus = dataset.busMap.get(busNo.trim());
  if (!bus) return null;
  const route = dataset.routeMap.get(bus.route_no);
  if (!route) return null;

  const serverTime = getIstTimeInfo(clock);
  const factor = dataset.factors[bus.type];
  const directionalStops = buildDirectionalStops(route, bus.direction, factor);
  const state = evaluateTripAtMinutes(bus, route, factor, serverTime.minutesOfDay);
  const unroundedDurationMin = route.totalBaseMin * factor;

  const stops: SimStopTimeEntry[] = directionalStops.map((s, idx) => {
    let stopState: SimStopTimeEntry['state'] = 'scheduled';
    if (state) {
      if (idx < state.segmentIndex) stopState = 'passed';
      else if (idx === state.segmentIndex) stopState = state.segmentFraction < 0.001 ? 'current' : 'passed';
      else if (idx === state.segmentIndex + 1) stopState = 'next';
      else stopState = 'upcoming';
    }
    return {
      name: s.name,
      lat: s.lat,
      lon: s.lon,
      offsetMin: Number(s.offsetMin.toFixed(2)),
      offsetMinDisplay: Math.round(s.offsetMin),
      scheduledTime: formatHHMMWithDayOffset(bus.depart_min + s.offsetMin),
      isMajorCity: s.isMajorCity,
      state: stopState,
    };
  });

  let nextDepartureInMin: number | null = null;
  let nextDepartureLabel: string | null = null;
  if (!state) {
    const diffToday = bus.depart_min - serverTime.minutesOfDay;
    const waitMin = diffToday >= 0 ? diffToday : diffToday + 1440;
    nextDepartureInMin = Math.round(waitMin);
    nextDepartureLabel = diffToday >= 0 ? `${bus.depart} today (IST)` : `${bus.depart} tomorrow (IST)`;
  }

  return {
    serverTime,
    detail: {
      serviceNo: bus.bus_no,
      bus_no: bus.bus_no,
      type: bus.type,
      typeLabel: dataset.types[bus.type],
      route_no: bus.route_no,
      routeName: route.name,
      viaStops: route.viaStops,
      isThroughHub: route.isThroughHub,
      direction: bus.direction,
      from: bus.from,
      to: bus.to,
      depart: bus.depart,
      depart_min: bus.depart_min,
      duration_min: bus.duration_min,
      unroundedDurationMin: Number(unroundedDurationMin.toFixed(2)),
      arrive: bus.arrive,
      crossesMidnight: bus.depart_min + bus.duration_min >= 1440,
      running: Boolean(state),
      position: state ? toVehiclePosition(bus, route, dataset, state) : null,
      nextDepartureInMin,
      nextDepartureLabel,
      stops,
      path: directionalStops.map((s) => [s.lat, s.lon] as [number, number]),
      majorCitiesOnRoute: directionalStops.filter((s) => s.isMajorCity).map((s) => s.name),
      trackingStatus: SIMULATED_TRACKING_STATUS,
      simulated: true,
      disclaimer: SIMULATED_DISCLAIMER,
    },
  };
}

export interface PathProjection {
  distKm: number;
  offsetMin: number;
  cumDistKm: number;
  nearestStopName: string;
}

/**
 * Projects a lat/lon point onto a polyline with cos(latitude) longitude scaling.
 * Optionally restricts candidate positions to those after `minOffsetMin`.
 */
export function projectPointOntoPath(
  stops: SimDirectionalStop[],
  lat: number,
  lon: number,
  minOffsetMin = -Infinity
): PathProjection | null {
  const refLatRad = lat * (Math.PI / 180);
  const cosLat = Math.cos(refLatRad);

  let best: PathProjection | null = null;

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];

    const ax = (a.lon - lon) * cosLat * KM_PER_DEG_LAT;
    const ay = (a.lat - lat) * KM_PER_DEG_LAT;
    const bx = (b.lon - lon) * cosLat * KM_PER_DEG_LAT;
    const by = (b.lat - lat) * KM_PER_DEG_LAT;

    const abx = bx - ax;
    const aby = by - ay;
    const abLenSq = abx * abx + aby * aby;
    let t = abLenSq > 0 ? -(ax * abx + ay * aby) / abLenSq : 0;
    t = Math.min(Math.max(t, 0), 1);

    // If caller requires projection after a minimum offset along the path, skip earlier portion
    const segSpan = b.offsetMin - a.offsetMin;
    if (b.offsetMin < minOffsetMin) continue;
    if (a.offsetMin < minOffsetMin && segSpan > 0) {
      const tMin = (minOffsetMin - a.offsetMin) / segSpan;
      if (t < tMin) t = tMin;
    }

    const px = ax + abx * t;
    const py = ay + aby * t;
    const distKm = Math.hypot(px, py);
    const offsetMin = a.offsetMin + segSpan * t;
    const cumDistKm = a.cumDistKm + (b.cumDistKm - a.cumDistKm) * t;
    const nearestStopName = t <= 0.5 ? a.name : b.name;

    if (!best || distKm < best.distKm) {
      best = { distKm, offsetMin, cumDistKm, nearestStopName };
    }
  }

  return best;
}

export function searchCorridorBuses(
  dataset: SimDataset,
  clock: Date | number,
  fromCoord: { lat: number; lon: number },
  toCoord: { lat: number; lon: number } | null = null,
  maxCorridorKm = MAX_CORRIDOR_KM
): { matches: SimSearchMatch[]; upcoming: SimUpcomingTrip[]; serverTime: SimServerTime } {
  const serverTime = getIstTimeInfo(clock);
  const matches: SimSearchMatch[] = [];
  const upcomingCandidates: Array<{ exactBoardingWait: number; trip: SimUpcomingTrip }> = [];

  // Cache directional stop arrays per route+direction+factor for fast search
  const stopsCache = new Map<string, SimDirectionalStop[]>();
  const getStops = (route: SimRoute, direction: 0 | 1, type: SimBusType) => {
    const key = `${route.route_no}:${direction}:${type}`;
    let cached = stopsCache.get(key);
    if (!cached) {
      cached = buildDirectionalStops(route, direction, dataset.factors[type]);
      stopsCache.set(key, cached);
    }
    return cached;
  };

  for (const bus of dataset.buses) {
    const route = dataset.routeMap.get(bus.route_no);
    if (!route) continue;
    const factor = dataset.factors[bus.type];
    const dirStops = getStops(route, bus.direction, bus.type);

    const fromProj = projectPointOntoPath(dirStops, fromCoord.lat, fromCoord.lon);
    if (!fromProj || fromProj.distKm > maxCorridorKm) continue;

    let toProj: PathProjection | null = null;
    if (toCoord) {
      // Destination must be strictly ahead of boarding point along travel direction
      toProj = projectPointOntoPath(dirStops, toCoord.lat, toCoord.lon, fromProj.offsetMin + 0.5);
      if (!toProj || toProj.distKm > maxCorridorKm) continue;
    }

    const state = evaluateTripAtMinutes(bus, route, factor, serverTime.minutesOfDay);
    if (state) {
      // Running bus matches only if boarding point is still ahead of (or right at) the bus
      if (fromProj.offsetMin < state.clampedElapsedMin - 1e-6) continue;

      const remainingKm = Math.max(0, fromProj.cumDistKm - state.cumDistKm);
      const etaToBoardingMin = Math.max(0, fromProj.offsetMin - state.clampedElapsedMin);
      const boardingAbsMin = bus.depart_min + fromProj.offsetMin;
      const destAbsMin = toProj ? bus.depart_min + toProj.offsetMin : null;

      matches.push({
        serviceNo: bus.bus_no,
        bus_no: bus.bus_no,
        type: bus.type,
        typeLabel: dataset.types[bus.type],
        route_no: bus.route_no,
        routeName: route.name,
        viaStops: route.viaStops,
        from: bus.from,
        to: bus.to,
        depart: bus.depart,
        arrive: bus.arrive,
        running: true,
        lat: Number(state.lat.toFixed(6)),
        lon: Number(state.lon.toFixed(6)),
        lng: Number(state.lon.toFixed(6)),
        bearing: Math.round(state.bearing),
        prevStop: state.prevStop,
        nextStop: state.nextStop,
        minutesToNext: Math.round(state.minutesToNextExact),
        remainingKmApprox: Number(remainingKm.toFixed(1)),
        etaToBoardingMin: Math.round(etaToBoardingMin),
        fromRoadKmApprox: Number(fromProj.distKm.toFixed(1)),
        boardingTime: formatHHMMWithDayOffset(boardingAbsMin),
        toRoadKmApprox: toProj ? Number(toProj.distKm.toFixed(1)) : null,
        destArrivalTime: destAbsMin !== null ? formatHHMMWithDayOffset(destAbsMin) : null,
        journeyDurationMin: toProj ? Math.round(toProj.offsetMin - fromProj.offsetMin) : null,
        boardingStopNearest: fromProj.nearestStopName,
        trackingStatus: SIMULATED_TRACKING_STATUS,
        simulated: true,
      });
    } else {
      // Next scheduled departure across midnight
      const diffToday = bus.depart_min - serverTime.minutesOfDay;
      const dayShift = diffToday > 0 ? 0 : 1440;
      const waitToDepartMin = diffToday > 0 ? diffToday : diffToday + 1440;
      const exactBoardingWait = waitToDepartMin + fromProj.offsetMin;
      const boardingAbsMin = dayShift + bus.depart_min + fromProj.offsetMin;
      const destAbsMin = toProj ? dayShift + bus.depart_min + toProj.offsetMin : null;

      upcomingCandidates.push({
        exactBoardingWait,
        trip: {
          serviceNo: bus.bus_no,
          bus_no: bus.bus_no,
          type: bus.type,
          typeLabel: dataset.types[bus.type],
          route_no: bus.route_no,
          routeName: route.name,
          viaStops: route.viaStops,
          from: bus.from,
          to: bus.to,
          depart: bus.depart,
          arrive: bus.arrive,
          running: false,
          statusLabel: 'not yet running',
          waitToDepartMin: Math.round(waitToDepartMin),
          boardingWaitMin: Math.round(exactBoardingWait),
          boardingTime: formatHHMMWithDayOffset(boardingAbsMin),
          fromRoadKmApprox: Number(fromProj.distKm.toFixed(1)),
          toRoadKmApprox: toProj ? Number(toProj.distKm.toFixed(1)) : null,
          destArrivalTime: destAbsMin !== null ? formatHHMMWithDayOffset(destAbsMin) : null,
          trackingStatus: SIMULATED_TRACKING_STATUS,
          simulated: true,
        },
      });
    }
  }

  matches.sort((a, b) => a.remainingKmApprox - b.remainingKmApprox || a.etaToBoardingMin - b.etaToBoardingMin);

  upcomingCandidates.sort(
    (a, b) => a.exactBoardingWait - b.exactBoardingWait || a.trip.waitToDepartMin - b.trip.waitToDepartMin
  );
  const upcoming: SimUpcomingTrip[] = upcomingCandidates.slice(0, 3).map((c) => c.trip);

  return { matches, upcoming, serverTime };
}
