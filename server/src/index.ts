import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { getBusFeedCatalog } from './catalog.js';
import { getCityCache, queryViewport, syncBusFeed } from './gtfsStore.js';
import { getLiveVehicles } from './realtime.js';

const app = express();
const PORT = Number(process.env.PORT || 4000);

app.use(cors({ origin: process.env.CORS_ORIGIN || 'http://localhost:5173' }));
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, timestamp: new Date().toISOString() });
});

app.get('/api/catalog', async (req, res) => {
  try {
    const data = await getBusFeedCatalog(req.query.refresh === '1');
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'Catalog fetch failed' });
  }
});

app.post('/api/cities/:feedId/sync', async (req, res) => {
  const key = process.env.ADMIN_API_KEY;
  if (!key || req.get('x-admin-key') !== key) {
    res.status(401).json({ error: 'Admin key required' });
    return;
  }
  try {
    const catalog = await getBusFeedCatalog();
    const entry = catalog.coveredBusFeeds.find(
      (f) => f.id === req.params.feedId
    );
    if (!entry) {
      res.status(404).json({ error: `Bus feed "${req.params.feedId}" not found in catalog` });
      return;
    }
    const synced = await syncBusFeed(entry);
    res.json({
      feedId: synced.feedId,
      source: synced.source,
      license: synced.license,
      syncedAt: synced.syncedAt,
      stopsCount: synced.stops.length,
      routesCount: synced.routes.length,
    });
  } catch (err) {
    res.status(502).json({ error: err instanceof Error ? err.message : 'GTFS sync failed' });
  }
});

app.get('/api/cities/:feedId/viewport', (req, res) => {
  const minLat = Number(req.query.minLat);
  const minLng = Number(req.query.minLng);
  const maxLat = Number(req.query.maxLat);
  const maxLng = Number(req.query.maxLng);

  if (![minLat, minLng, maxLat, maxLng].every(Number.isFinite)) {
    res.status(400).json({ error: 'Valid minLat, minLng, maxLat, maxLng query params required' });
    return;
  }

  if (!getCityCache(req.params.feedId)) {
    res.status(404).json({ error: 'City not synced yet. POST /api/cities/:feedId/sync first.' });
    return;
  }

  const data = queryViewport(req.params.feedId, { minLat, minLng, maxLat, maxLng });
  res.json(data);
});

app.get('/api/cities/:feedId/live', async (req, res) => {
  const minLat = Number(req.query.minLat);
  const minLng = Number(req.query.minLng);
  const maxLat = Number(req.query.maxLat);
  const maxLng = Number(req.query.maxLng);
  const hasBbox = [minLat, minLng, maxLat, maxLng].every(Number.isFinite);

  const live = await getLiveVehicles(
    req.params.feedId,
    hasBbox ? { minLat, minLng, maxLat, maxLng } : undefined
  );
  res.json(live);
});

app.listen(PORT, () => {
  console.log(`IndiaBus backend running on http://localhost:${PORT}`);
});
