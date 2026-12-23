import { Router, type Request, type Response } from 'express';
import { isValidCoord } from '../config.js';
import {
  getBusDetail,
  getIstTimeInfo,
  getRunningVehicles,
  MAX_CORRIDOR_KM,
  searchCorridorBuses,
} from './engine.js';
import { resolvePlace, type NominatimFetcher } from './geocoder.js';
import {
  MAJOR_CITIES,
  SIMULATED_DISCLAIMER,
  SIMULATED_TRACKING_STATUS,
  type SimResolvedPlace,
  type TimetableSimProvider,
} from './types.js';

function parseOptionalFiniteNumber(raw: unknown): number | undefined | 'INVALID' {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string') return 'INVALID';
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : 'INVALID';
}

export interface KanpurSimRouterOptions {
  clock?: () => Date | number;
  nominatimFetch?: NominatimFetcher;
}

export function createKanpurSimRouter(
  provider: TimetableSimProvider,
  options: KanpurSimRouterOptions = {}
): Router {
  const router = Router();
  const nowClock = options.clock || (() => Date.now());

  const baseEnvelope = (dataset: ReturnType<TimetableSimProvider['getDataset']>, clockVal: Date | number) => ({
    simulated: true as const,
    trackingStatus: SIMULATED_TRACKING_STATUS,
    providerId: provider.id,
    label: provider.label,
    note: SIMULATED_DISCLAIMER,
    sampleDataNote: dataset.note,
    serverTime: getIstTimeInfo(clockVal),
  });

  // GET /api/sim/kanpur/stops
  router.get('/stops', (_req: Request, res: Response) => {
    const dataset = provider.getDataset();
    const clockVal = nowClock();
    res.json({
      ...baseEnvelope(dataset, clockVal),
      majorCities: [...MAJOR_CITIES],
      stops: dataset.knownStops,
      totalStops: dataset.knownStops.length,
    });
  });

  // GET /api/sim/kanpur/routes
  router.get('/routes', (_req: Request, res: Response) => {
    const dataset = provider.getDataset();
    const clockVal = nowClock();
    res.json({
      ...baseEnvelope(dataset, clockVal),
      factors: dataset.factors,
      types: dataset.types,
      totalRoutes: dataset.routes.length,
      totalDailyTrips: dataset.buses.length,
      routes: dataset.routes.map((r) => ({
        route_no: r.route_no,
        name: r.name,
        viaStops: r.viaStops,
        isThroughHub: r.isThroughHub,
        totalBaseMin: r.totalBaseMin,
        forwardTrips: r.forwardTrips,
        returnTrips: r.returnTrips,
        totalTrips: r.totalTrips,
        stops: r.stops,
      })),
    });
  });

  // GET /api/sim/kanpur/vehicles?type=&route=&q=&reaching=
  router.get('/vehicles', (req: Request, res: Response) => {
    const dataset = provider.getDataset();
    const clockVal = nowClock();

    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    const route = typeof req.query.route === 'string' ? req.query.route : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q : undefined;
    const reaching = typeof req.query.reaching === 'string' ? req.query.reaching : undefined;

    if (route && !dataset.routeMap.has(route.trim())) {
      res.status(400).json({ error: `Unknown route_no '${route.trim()}'.` });
      return;
    }

    try {
      const result = getRunningVehicles(dataset, clockVal, { type, route, q, reaching });
      res.json({
        ...baseEnvelope(dataset, clockVal),
        serverTime: result.serverTime,
        count: result.vehicles.length,
        totalRunning: result.totalRunning,
        typeCounts: result.typeCounts,
        vehicles: result.vehicles,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid filter parameters.',
      });
    }
  });

  // GET /api/sim/kanpur/buses/:busNo
  router.get('/buses/:busNo', (req: Request, res: Response) => {
    const dataset = provider.getDataset();
    const busNo = typeof req.params.busNo === 'string' ? req.params.busNo.trim() : '';
    if (!busNo || !/^[a-zA-Z0-9_-]{1,24}$/.test(busNo)) {
      res.status(400).json({ error: 'Invalid service number format.' });
      return;
    }

    const clockVal = nowClock();
    const found = getBusDetail(dataset, busNo, clockVal);
    if (!found) {
      res.status(404).json({ error: `Simulated service '${busNo}' not found.` });
      return;
    }

    res.json({
      ...baseEnvelope(dataset, clockVal),
      serverTime: found.serverTime,
      bus: found.detail,
    });
  });

  // GET /api/sim/kanpur/search?from=&to=&fromLat=&fromLng=&toLat=&toLng=
  router.get('/search', async (req: Request, res: Response) => {
    const dataset = provider.getDataset();
    const clockVal = nowClock();

    const fromName = typeof req.query.from === 'string' ? req.query.from.trim() : '';
    const toName = typeof req.query.to === 'string' ? req.query.to.trim() : '';

    const fromLat = parseOptionalFiniteNumber(req.query.fromLat);
    const fromLng = parseOptionalFiniteNumber(req.query.fromLng ?? req.query.fromLon);
    const toLat = parseOptionalFiniteNumber(req.query.toLat);
    const toLng = parseOptionalFiniteNumber(req.query.toLng ?? req.query.toLon);

    if (fromLat === 'INVALID' || fromLng === 'INVALID' || toLat === 'INVALID' || toLng === 'INVALID') {
      res.status(400).json({ error: 'Invalid coordinate query parameter.' });
      return;
    }

    const hasFromCoord = fromLat !== undefined || fromLng !== undefined;
    if (hasFromCoord && (fromLat === undefined || fromLng === undefined || !isValidCoord(fromLat, fromLng))) {
      res.status(400).json({ error: 'Valid fromLat and fromLng coordinates are required together.' });
      return;
    }

    const hasToCoord = toLat !== undefined || toLng !== undefined;
    if (hasToCoord && (toLat === undefined || toLng === undefined || !isValidCoord(toLat, toLng))) {
      res.status(400).json({ error: 'Valid toLat and toLng coordinates are required together.' });
      return;
    }

    if (!fromName && !hasFromCoord) {
      res.status(400).json({ error: 'Provide a "from" place name or fromLat/fromLng coordinates.' });
      return;
    }

    let fromPlace: SimResolvedPlace;
    let toPlace: SimResolvedPlace | null = null;
    try {
      fromPlace = await resolvePlace(
        dataset,
        { name: fromName || undefined, lat: fromLat, lon: fromLng },
        options.nominatimFetch
      );
      if (toName || hasToCoord) {
        toPlace = await resolvePlace(
          dataset,
          { name: toName || undefined, lat: toLat, lon: toLng },
          options.nominatimFetch
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to resolve place.';
      const status = msg.includes('Nominatim') ? 502 : 404;
      res.status(status).json({ error: msg });
      return;
    }

    if (toPlace && fromPlace.label.toLowerCase() === toPlace.label.toLowerCase()) {
      res.status(400).json({ error: 'From and To locations must be different.' });
      return;
    }

    const { matches, upcoming, serverTime } = searchCorridorBuses(
      dataset,
      clockVal,
      { lat: fromPlace.lat, lon: fromPlace.lon },
      toPlace ? { lat: toPlace.lat, lon: toPlace.lon } : null,
      MAX_CORRIDOR_KM
    );

    res.json({
      ...baseEnvelope(dataset, clockVal),
      serverTime,
      fromPlace,
      toPlace,
      maxCorridorKm: MAX_CORRIDOR_KM,
      distanceNote: 'All distances are approximate (straight-line segments between cities).',
      matches,
      upcoming,
    });
  });

  return router;
}
