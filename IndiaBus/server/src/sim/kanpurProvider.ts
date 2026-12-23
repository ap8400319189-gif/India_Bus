import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isValidCoord } from '../config.js';
import {
  MAJOR_CITY_SET,
  SIMULATED_DISCLAIMER,
  type RawSimBus,
  type RawSimRoute,
  type RawSimStop,
  type SimBusType,
  type SimDataset,
  type SimRoute,
  type TimetableSimProvider,
} from './types.js';

const VALID_TYPES: ReadonlyArray<SimBusType> = ['J', 'G', 'P'];

export function formatHHMM(totalMin: number): string {
  const normalized = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatHHMMWithDayOffset(totalMin: number): string {
  const rounded = Math.round(totalMin);
  const dayOffset = Math.floor(rounded / 1440);
  const base = formatHHMM(rounded);
  return dayOffset > 0 ? `${base} +${dayOffset}` : base;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Validates raw timetable JSON strictly and constructs indexed route/bus/stop maps.
 * Throws descriptive errors on any schema, coordinate, uniqueness, or timing inconsistency.
 */
export function validateAndBuildDataset(
  raw: unknown,
  meta: { providerId: string; label: string; hubCity: string }
): SimDataset {
  if (!isPlainObject(raw)) {
    throw new Error(`[${meta.providerId}] Timetable JSON must be an object.`);
  }

  const note = typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim() : '';
  if (!note) {
    throw new Error(`[${meta.providerId}] Missing or invalid 'note' field.`);
  }

  if (!isPlainObject(raw.factors)) {
    throw new Error(`[${meta.providerId}] Missing or invalid 'factors' map.`);
  }
  const factors = {} as Record<SimBusType, number>;
  for (const t of VALID_TYPES) {
    const val = raw.factors[t];
    if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0 || val > 5) {
      throw new Error(`[${meta.providerId}] Invalid speed factor for type '${t}': ${String(val)}`);
    }
    factors[t] = val;
  }

  if (!isPlainObject(raw.types)) {
    throw new Error(`[${meta.providerId}] Missing or invalid 'types' map.`);
  }
  const types = {} as Record<SimBusType, string>;
  for (const t of VALID_TYPES) {
    const val = raw.types[t];
    if (typeof val !== 'string' || !val.trim()) {
      throw new Error(`[${meta.providerId}] Missing display label for type '${t}'.`);
    }
    types[t] = val.trim();
  }

  if (!Array.isArray(raw.routes) || raw.routes.length === 0) {
    throw new Error(`[${meta.providerId}] 'routes' must be a non-empty array.`);
  }
  if (!Array.isArray(raw.buses) || raw.buses.length === 0) {
    throw new Error(`[${meta.providerId}] 'buses' must be a non-empty array.`);
  }

  const routeMap = new Map<string, SimRoute>();
  const routes: SimRoute[] = [];
  const stopMap = new Map<string, { name: string; lat: number; lon: number; isMajorCity: boolean }>();

  for (let i = 0; i < raw.routes.length; i++) {
    const entry = raw.routes[i];
    if (!isPlainObject(entry)) {
      throw new Error(`[${meta.providerId}] Route at index ${i} must be an object.`);
    }
    const routeNo = typeof entry.route_no === 'string' ? entry.route_no.trim() : '';
    if (!routeNo) {
      throw new Error(`[${meta.providerId}] Route at index ${i} is missing 'route_no'.`);
    }
    if (routeMap.has(routeNo)) {
      throw new Error(`[${meta.providerId}] Duplicate route_no '${routeNo}'.`);
    }
    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!name) {
      throw new Error(`[${meta.providerId}] Route '${routeNo}' is missing 'name'.`);
    }
    if (!Array.isArray(entry.stops) || entry.stops.length < 2) {
      throw new Error(`[${meta.providerId}] Route '${routeNo}' must have at least 2 stops.`);
    }

    const stops: RawSimStop[] = [];
    let prevOffset = -Infinity;
    for (let j = 0; j < entry.stops.length; j++) {
      const s = entry.stops[j];
      if (!isPlainObject(s)) {
        throw new Error(`[${meta.providerId}] Route '${routeNo}' stop ${j} must be an object.`);
      }
      const stopName = typeof s.name === 'string' ? s.name.trim() : '';
      if (!stopName) {
        throw new Error(`[${meta.providerId}] Route '${routeNo}' stop ${j} is missing 'name'.`);
      }
      if (typeof s.lat !== 'number' || typeof s.lon !== 'number' || !isValidCoord(s.lat, s.lon)) {
        throw new Error(
          `[${meta.providerId}] Route '${routeNo}' stop '${stopName}' has invalid coordinates (${String(s.lat)}, ${String(s.lon)}).`
        );
      }
      const lat: number = s.lat;
      const lon: number = s.lon;
      const offset = s.base_offset_min;
      if (typeof offset !== 'number' || !Number.isFinite(offset) || offset < 0) {
        throw new Error(
          `[${meta.providerId}] Route '${routeNo}' stop '${stopName}' has invalid base_offset_min (${String(offset)}).`
        );
      }
      if (j === 0 && offset !== 0) {
        throw new Error(
          `[${meta.providerId}] Route '${routeNo}' first stop '${stopName}' must have base_offset_min = 0 (got ${offset}).`
        );
      }
      if (offset <= prevOffset) {
        throw new Error(
          `[${meta.providerId}] Route '${routeNo}' stop '${stopName}' has non-increasing base_offset_min (${offset} <= ${prevOffset}).`
        );
      }
      prevOffset = offset;
      stops.push({ name: stopName, lat, lon, base_offset_min: offset });

      const key = stopName.toLowerCase();
      if (!stopMap.has(key)) {
        stopMap.set(key, {
          name: stopName,
          lat,
          lon,
          isMajorCity: MAJOR_CITY_SET.has(stopName),
        });
      }
    }

    const totalBaseMin = stops[stops.length - 1].base_offset_min;
    const viaStops = stops.slice(1, -1).map((s) => s.name);
    const hubLower = meta.hubCity.toLowerCase();
    const isThroughHub =
      stops[0].name.toLowerCase() !== hubLower &&
      stops[stops.length - 1].name.toLowerCase() !== hubLower &&
      stops.some((s) => s.name.toLowerCase() === hubLower);

    const routeObj: SimRoute = {
      route_no: routeNo,
      name,
      stops,
      totalBaseMin,
      viaStops,
      isThroughHub,
      forwardTrips: 0,
      returnTrips: 0,
      totalTrips: 0,
    };
    routes.push(routeObj);
    routeMap.set(routeNo, routeObj);
  }

  const buses: RawSimBus[] = [];
  const busMap = new Map<string, RawSimBus>();

  for (let i = 0; i < raw.buses.length; i++) {
    const b = raw.buses[i];
    if (!isPlainObject(b)) {
      throw new Error(`[${meta.providerId}] Bus at index ${i} must be an object.`);
    }
    const busNo = typeof b.bus_no === 'string' ? b.bus_no.trim() : '';
    if (!busNo) {
      throw new Error(`[${meta.providerId}] Bus at index ${i} is missing 'bus_no'.`);
    }
    if (busMap.has(busNo)) {
      throw new Error(`[${meta.providerId}] Duplicate bus_no '${busNo}'.`);
    }

    const type = b.type as SimBusType;
    if (!VALID_TYPES.includes(type)) {
      throw new Error(`[${meta.providerId}] Bus '${busNo}' has invalid type '${String(b.type)}'.`);
    }

    const routeNo = typeof b.route_no === 'string' ? b.route_no.trim() : '';
    const route = routeMap.get(routeNo);
    if (!route) {
      throw new Error(`[${meta.providerId}] Bus '${busNo}' references unknown route_no '${routeNo}'.`);
    }

    const direction = b.direction;
    if (direction !== 0 && direction !== 1) {
      throw new Error(`[${meta.providerId}] Bus '${busNo}' has invalid direction '${String(direction)}'.`);
    }

    const expectedFrom = direction === 0 ? route.stops[0].name : route.stops[route.stops.length - 1].name;
    const expectedTo = direction === 0 ? route.stops[route.stops.length - 1].name : route.stops[0].name;
    const from = typeof b.from === 'string' ? b.from.trim() : '';
    const to = typeof b.to === 'string' ? b.to.trim() : '';
    if (from !== expectedFrom || to !== expectedTo) {
      throw new Error(
        `[${meta.providerId}] Bus '${busNo}' endpoints (${from} -> ${to}) do not match route '${routeNo}' direction ${direction} (${expectedFrom} -> ${expectedTo}).`
      );
    }

    const departMin = b.depart_min;
    if (typeof departMin !== 'number' || !Number.isInteger(departMin) || departMin < 0 || departMin >= 1440) {
      throw new Error(`[${meta.providerId}] Bus '${busNo}' has invalid depart_min '${String(departMin)}'.`);
    }
    const depart = typeof b.depart === 'string' ? b.depart.trim() : '';
    const expectedDepart = formatHHMM(departMin);
    if (depart !== expectedDepart) {
      throw new Error(
        `[${meta.providerId}] Bus '${busNo}' depart '${depart}' does not match depart_min ${departMin} (expected '${expectedDepart}').`
      );
    }

    const expectedDuration = Math.round(route.totalBaseMin * factors[type]);
    const durationMin = b.duration_min;
    if (typeof durationMin !== 'number' || durationMin !== expectedDuration) {
      throw new Error(
        `[${meta.providerId}] Bus '${busNo}' duration_min ${String(durationMin)} does not match formula Math.round(${route.totalBaseMin} * ${factors[type]}) = ${expectedDuration}.`
      );
    }

    const arrive = typeof b.arrive === 'string' ? b.arrive.trim() : '';
    const expectedArrive = formatHHMMWithDayOffset(departMin + durationMin);
    if (arrive !== expectedArrive) {
      throw new Error(
        `[${meta.providerId}] Bus '${busNo}' arrive '${arrive}' does not match formula (expected '${expectedArrive}').`
      );
    }

    const busObj: RawSimBus = {
      bus_no: busNo,
      type,
      route_no: routeNo,
      direction,
      from,
      to,
      depart,
      depart_min: departMin,
      duration_min: durationMin,
      arrive,
    };
    buses.push(busObj);
    busMap.set(busNo, busObj);
    if (direction === 0) route.forwardTrips += 1;
    else route.returnTrips += 1;
    route.totalTrips += 1;
  }

  const knownStops = Array.from(stopMap.values()).sort((a, b) => a.name.localeCompare(b.name));

  return {
    providerId: meta.providerId,
    label: meta.label,
    hubCity: meta.hubCity,
    note,
    disclaimer: SIMULATED_DISCLAIMER,
    factors,
    types,
    routes,
    routeMap,
    buses,
    busMap,
    knownStops,
    stopMap,
  };
}

export function resolveKanpurDataPath(): string {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(thisDir, '../../data/kanpur/bus_data.json');
}

export class JsonTimetableSimProvider implements TimetableSimProvider {
  readonly id: string;
  readonly label: string;
  readonly isSampleData = true;
  private readonly dataset: SimDataset;

  constructor(filePath: string, meta: { providerId: string; label: string; hubCity: string }) {
    this.id = meta.providerId;
    this.label = meta.label;
    let rawText: string;
    try {
      rawText = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      throw new Error(
        `Failed to load timetable simulation data at ${filePath}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch (err) {
      throw new Error(
        `Invalid JSON in timetable simulation data at ${filePath}: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    this.dataset = validateAndBuildDataset(parsed, meta);
  }

  getDataset(): SimDataset {
    return this.dataset;
  }
}

let cachedKanpurProvider: TimetableSimProvider | null = null;

export function getKanpurSimProvider(): TimetableSimProvider {
  if (!cachedKanpurProvider) {
    cachedKanpurProvider = new JsonTimetableSimProvider(resolveKanpurDataPath(), {
      providerId: 'kanpur-sim',
      label: 'Kanpur (Simulated)',
      hubCity: 'Kanpur',
    });
  }
  return cachedKanpurProvider;
}

export type { RawSimRoute, RawSimBus };
