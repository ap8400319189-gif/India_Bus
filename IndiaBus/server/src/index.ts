import 'dotenv/config';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import { getBusFeedCatalog } from './catalog.js';
import {
  findNearbyStops,
  getCityCache,
  getRouteDetail,
  listSyncedFeeds,
  queryViewport,
  searchRoutes,
  searchStops,
  syncBusFeed,
} from './gtfsStore.js';
import {
  getLiveFeedStatuses,
  getLiveVehicles,
  getServiceAlerts,
  getTripUpdates,
} from './realtime.js';
import { getSupabaseStatus, syncStaticFeedToSupabase } from './supabaseSync.js';
import { createAbhiBusRouter } from './abhibus.js';
import { getKanpurSimProvider } from './sim/kanpurProvider.js';
import { createKanpurSimRouter } from './sim/routes.js';
import {
  getCorsOrigins,
  getPort,
  isValidBbox,
  isValidCoord,
  isValidFeedId,
  redactSecrets,
  timingSafeEqualStrings,
} from './config.js';

function createSimpleRateLimiter(windowMs: number, maxRequests: number) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const existing = buckets.get(ip);
    if (!existing || now > existing.resetAt) {
      if (buckets.size >= 5000) {
        for (const [k, v] of buckets) {
          if (now > v.resetAt) buckets.delete(k);
        }
        if (buckets.size >= 5000) {
          const oldestKey = buckets.keys().next().value;
          if (oldestKey !== undefined) buckets.delete(oldestKey);
        }
      }
      buckets.set(ip, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    existing.count += 1;
    if (existing.count > maxRequests) {
      res.status(429).json({ error: 'Too many requests. Please slow down.' });
      return;
    }
    next();
  };
}

function parseFiniteQueryNumber(raw: unknown): number {
  if (typeof raw !== 'string') return NaN;
  const trimmed = raw.trim();
  if (!trimmed) return NaN;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : NaN;
}

function getConfiguredSecrets(): (string | undefined)[] {
  return [
    process.env.ADMIN_API_KEY,
    process.env.DELHI_OTD_API_KEY,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
  ];
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Respect a single reverse proxy hop by default so req.ip reflects the real visitor IP
  const rawTrustProxy = process.env.TRUST_PROXY?.trim();
  app.set(
    'trust proxy',
    rawTrustProxy === 'false' || rawTrustProxy === '0'
      ? false
      : rawTrustProxy && /^\d+$/.test(rawTrustProxy)
      ? Number(rawTrustProxy)
      : 1
  );

  // Basic security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const allowedOrigins = getCorsOrigins();
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'x-admin-key'],
    })
  );

  app.use(express.json({ limit: '256kb' }));
  app.use('/api', createSimpleRateLimiter(60_000, 240));
  const syncRateLimiter = createSimpleRateLimiter(60_000, 15);

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'indiabus-backend',
      timestamp: new Date().toISOString(),
      syncedFeedsCount: listSyncedFeeds().length,
      supabase: getSupabaseStatus(),
      delhiOtdConfigured: Boolean(
        process.env.DELHI_OTD_RT_URL?.trim() && process.env.DELHI_OTD_API_KEY?.trim()
      ),
    });
  });

  // Catalog of all verified Indian bus GTFS & GTFS-RT feeds
  app.get('/api/catalog', async (req, res) => {
    try {
      const data = await getBusFeedCatalog(req.query.refresh === '1');
      const syncedMap = new Map(listSyncedFeeds().map((s) => [s.feedId, s]));
      res.json({
        ...data,
        syncedFeeds: Array.from(syncedMap.values()),
      });
    } catch (err) {
      res.status(502).json({
        error: redactSecrets(
          err instanceof Error ? err.message : 'Catalog fetch failed',
          getConfiguredSecrets()
        ),
      });
    }
  });

  // Live feed health overview across all public live Indian bus networks
  app.get('/api/live/status', async (_req, res) => {
    try {
      const statuses = await getLiveFeedStatuses();
      res.json({
        checkedAt: new Date().toISOString(),
        feeds: statuses,
      });
    } catch (err) {
      res.status(502).json({
        error: redactSecrets(
          err instanceof Error ? err.message : 'Failed to inspect live feeds status',
          getConfiguredSecrets()
        ),
      });
    }
  });

  // List synced static feeds held in backend memory
  app.get('/api/cities/synced', (_req, res) => {
    res.json({ feeds: listSyncedFeeds() });
  });

  // Download & parse static GTFS ZIP for a feed
  // Protected by ADMIN_API_KEY unless ALLOW_DEV_SYNC=true explicitly for local development
  app.post('/api/cities/:feedId/sync', syncRateLimiter, async (req, res) => {
    const feedId = req.params.feedId;
    if (!isValidFeedId(feedId)) {
      res.status(400).json({ error: 'Invalid feedId format.' });
      return;
    }

    const adminKey = process.env.ADMIN_API_KEY?.trim();
    const allowDevSync = process.env.ALLOW_DEV_SYNC === 'true';
    const providedKey = req.get('x-admin-key')?.trim() || '';
    if (adminKey) {
      if (!providedKey) {
        res.status(401).json({
          code: 'ADMIN_KEY_REQUIRED',
          error:
            'Authorization required. Enter your Admin Key in Admin & GTFS Pipeline (passed via x-admin-key header).',
        });
        return;
      }
      if (!timingSafeEqualStrings(providedKey, adminKey)) {
        res.status(401).json({
          code: 'INVALID_ADMIN_KEY',
          error: 'Invalid x-admin-key header. Verify ADMIN_API_KEY on the backend.',
        });
        return;
      }
    } else if (!allowDevSync) {
      res.status(401).json({
        code: 'SYNC_DISABLED',
        error:
          'Sync endpoint is locked. Set ADMIN_API_KEY (and pass x-admin-key) or set ALLOW_DEV_SYNC=true for local development.',
      });
      return;
    }

    try {
      const catalog = await getBusFeedCatalog();
      const entry = catalog.coveredBusFeeds.find((f) => f.id === feedId);
      if (!entry) {
        res.status(404).json({ error: `Bus feed "${feedId}" not found in catalog.` });
        return;
      }
      if (!entry.hasStaticFeed) {
        res.status(400).json({
          error: `Bus feed "${feedId}" has no public static GTFS ZIP (live tracking may still be available).`,
        });
        return;
      }
      const forceDownload = req.query.force === '1';
      const synced = await syncBusFeed(entry, { forceDownload });
      let supabaseSynced = false;
      try {
        supabaseSynced = await syncStaticFeedToSupabase(entry, synced);
      } catch (dbErr) {
        console.warn(
          `Supabase sync warning for ${feedId}:`,
          redactSecrets(dbErr instanceof Error ? dbErr.message : String(dbErr), getConfiguredSecrets())
        );
      }

      res.json({
        feedId: synced.feedId,
        name: synced.name,
        state: synced.state,
        source: synced.source,
        sourceUrl: synced.sourceUrl,
        license: synced.license,
        syncedAt: synced.syncedAt,
        stopsCount: synced.stops.length,
        routesCount: synced.routes.length,
        tripsCount: synced.totalTripsInFeed,
        hasLiveFeed: entry.hasLiveFeed,
        supabaseSynced,
      });
    } catch (err) {
      res.status(502).json({
        error: redactSecrets(
          err instanceof Error ? err.message : 'GTFS sync failed',
          getConfiguredSecrets()
        ),
      });
    }
  });

  // Viewport stops & routes (with optional bounding box)
  app.get('/api/cities/:feedId/viewport', (req, res) => {
    const feedId = req.params.feedId;
    if (!isValidFeedId(feedId)) {
      res.status(400).json({ error: 'Invalid feedId format.' });
      return;
    }

    const minLat = parseFiniteQueryNumber(req.query.minLat);
    const minLng = parseFiniteQueryNumber(req.query.minLng);
    const maxLat = parseFiniteQueryNumber(req.query.maxLat);
    const maxLng = parseFiniteQueryNumber(req.query.maxLng);

    if (!isValidBbox(minLat, minLng, maxLat, maxLng)) {
      res.status(400).json({
        error: 'Valid minLat, minLng, maxLat, maxLng query params required (-90..90, -180..180, min <= max).',
      });
      return;
    }

    if (!getCityCache(feedId)) {
      res.status(404).json({ error: 'City not synced yet. POST /api/cities/:feedId/sync first.' });
      return;
    }

    const limitStops = Number(req.query.limitStops || 600);
    const limitRoutes = Number(req.query.limitRoutes || 40);
    const data = queryViewport(
      feedId,
      { minLat, minLng, maxLat, maxLng },
      Number.isFinite(limitStops) ? Math.min(Math.max(limitStops, 1), 2000) : 600,
      Number.isFinite(limitRoutes) ? Math.min(Math.max(limitRoutes, 1), 150) : 40
    );
    res.json(data);
  });

  // Case-insensitive partial route search (by number, name, operator, origin, destination, or stop)
  app.get('/api/cities/:feedId/routes', (req, res) => {
    const feedId = req.params.feedId;
    if (!isValidFeedId(feedId)) {
      res.status(400).json({ error: 'Invalid feedId format.' });
      return;
    }
    const result = searchRoutes(feedId, {
      q: typeof req.query.q === 'string' ? req.query.q : undefined,
      origin: typeof req.query.origin === 'string' ? req.query.origin : undefined,
      destination: typeof req.query.destination === 'string' ? req.query.destination : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 50,
      offset: req.query.offset ? Number(req.query.offset) : 0,
    });
    if (!result) {
      res.status(404).json({ error: 'City not synced yet. POST /api/cities/:feedId/sync first.' });
      return;
    }
    res.json(result);
  });

  // Route detail with ordered stops, scheduled times, shape geometry, distance, duration
  app.get('/api/cities/:feedId/routes/:routeId', (req, res) => {
    const feedId = req.params.feedId;
    if (!isValidFeedId(feedId)) {
      res.status(400).json({ error: 'Invalid feedId format.' });
      return;
    }
    const detail = getRouteDetail(feedId, req.params.routeId);
    if (detail === null) {
      res.status(404).json({ error: 'City not synced yet. POST /api/cities/:feedId/sync first.' });
      return;
    }
    if (detail === undefined) {
      res.status(404).json({ error: `Route "${req.params.routeId}" not found in "${feedId}".` });
      return;
    }
    res.json(detail);
  });

  // Stop search (case-insensitive partial match)
  app.get('/api/cities/:feedId/stops', (req, res) => {
    const feedId = req.params.feedId;
    if (!isValidFeedId(feedId)) {
      res.status(400).json({ error: 'Invalid feedId format.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = req.query.limit ? Number(req.query.limit) : 30;
    const result = searchStops(feedId, q, Number.isFinite(limit) ? limit : 30);
    if (!result) {
      res.status(404).json({ error: 'City not synced yet. POST /api/cities/:feedId/sync first.' });
      return;
    }
    res.json(result);
  });

  // Nearby stops by coordinates & radius
  app.get('/api/cities/:feedId/stops/nearby', (req, res) => {
    const feedId = req.params.feedId;
    if (!isValidFeedId(feedId)) {
      res.status(400).json({ error: 'Invalid feedId format.' });
      return;
    }
    const lat = parseFiniteQueryNumber(req.query.lat);
    const lng = parseFiniteQueryNumber(req.query.lng);
    if (!isValidCoord(lat, lng)) {
      res.status(400).json({ error: 'Valid lat and lng query params required.' });
      return;
    }
    const radiusMeters = req.query.radius ? Number(req.query.radius) : 1500;
    const limit = req.query.limit ? Number(req.query.limit) : 40;
    const result = findNearbyStops(
      feedId,
      lat,
      lng,
      Number.isFinite(radiusMeters) ? radiusMeters : 1500,
      Number.isFinite(limit) ? limit : 40
    );
    if (!result) {
      res.status(404).json({ error: 'City not synced yet. POST /api/cities/:feedId/sync first.' });
      return;
    }
    res.json(result);
  });

  // Live GTFS-Realtime Vehicle Positions (enriched with TripUpdates & static GTFS)
  app.get('/api/cities/:feedId/live', async (req, res) => {
    const feedId = req.params.feedId;
    if (!isValidFeedId(feedId)) {
      res.status(400).json({ error: 'Invalid feedId format.' });
      return;
    }

    const hasAnyBbox =
      req.query.minLat !== undefined ||
      req.query.minLng !== undefined ||
      req.query.maxLat !== undefined ||
      req.query.maxLng !== undefined;

    let bbox: { minLat: number; minLng: number; maxLat: number; maxLng: number } | undefined;
    if (hasAnyBbox) {
      const minLat = parseFiniteQueryNumber(req.query.minLat);
      const minLng = parseFiniteQueryNumber(req.query.minLng);
      const maxLat = parseFiniteQueryNumber(req.query.maxLat);
      const maxLng = parseFiniteQueryNumber(req.query.maxLng);
      if (!isValidBbox(minLat, minLng, maxLat, maxLng)) {
        res.status(400).json({ error: 'Invalid bbox coordinates.' });
        return;
      }
      bbox = { minLat, minLng, maxLat, maxLng };
    }

    try {
      const live = await getLiveVehicles(feedId, bbox, {
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        routeId: typeof req.query.routeId === 'string' ? req.query.routeId : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
      });
      res.json(live);
    } catch (err) {
      res.status(502).json({
        error: redactSecrets(
          err instanceof Error ? err.message : 'Failed to load live vehicles',
          getConfiguredSecrets()
        ),
      });
    }
  });

  // GTFS-Realtime Trip Updates
  app.get('/api/cities/:feedId/trip-updates', async (req, res) => {
    const feedId = req.params.feedId;
    if (!isValidFeedId(feedId)) {
      res.status(400).json({ error: 'Invalid feedId format.' });
      return;
    }
    try {
      const updates = await getTripUpdates(feedId);
      res.json(updates);
    } catch (err) {
      res.status(502).json({
        error: redactSecrets(
          err instanceof Error ? err.message : 'Failed to load trip updates',
          getConfiguredSecrets()
        ),
      });
    }
  });

  // GTFS-Realtime Service Alerts
  app.get('/api/cities/:feedId/alerts', async (req, res) => {
    const feedId = req.params.feedId;
    if (!isValidFeedId(feedId)) {
      res.status(400).json({ error: 'Invalid feedId format.' });
      return;
    }
    try {
      const alerts = await getServiceAlerts(feedId);
      res.json(alerts);
    } catch (err) {
      res.status(502).json({
        error: redactSecrets(
          err instanceof Error ? err.message : 'Failed to load service alerts',
          getConfiguredSecrets()
        ),
      });
    }
  });

  // Isolated Kanpur sample timetable simulation (never mixed into GTFS-RT or Supabase live_locations)
  const kanpurSimProvider = getKanpurSimProvider();
  app.use('/api/sim/kanpur', createKanpurSimRouter(kanpurSimProvider));

  // All-India intercity bus search backed by AbhiBus public MCP endpoint
  app.use('/api/buses', createAbhiBusRouter());

  // 404 handler for unknown API routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global safe error handler (no stack traces leaked)
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled backend error:', err.message);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}

const isDirectRun =
  Boolean(process.argv[1]) && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const PORT = getPort();
  const app = createApp();
  app.listen(PORT, () => {
    console.log(`IndiaBus backend running on http://localhost:${PORT}`);
  });
}
