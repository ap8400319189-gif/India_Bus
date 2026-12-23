import assert from 'node:assert/strict';
import { test, describe, before, beforeEach, after } from 'node:test';
import type { AddressInfo } from 'node:net';
import AdmZip from 'adm-zip';
import GtfsRealtimeBindings from 'gtfs-realtime-bindings';
import { parseCatalogPayload } from '../catalog.js';
import {
  clearCityCacheForTest,
  findNearbyStops,
  parseGtfsZipBuffer,
  queryViewport,
  searchRoutes,
  searchStops,
  setCityCacheForTest,
} from '../gtfsStore.js';
import {
  classifyFeedHealth,
  clearRealtimeCacheForTest,
  decodeServiceAlertsBuffer,
  decodeTripUpdatesBuffer,
  decodeVehiclePositionsBuffer,
  toUnixSec,
} from '../realtime.js';
import {
  isSafePublicHttpUrl,
  isValidBbox,
  isValidCoord,
  isValidFeedId,
  redactSecrets,
  timingSafeEqualStrings,
} from '../config.js';
import { createApp } from '../index.js';

function buildSampleGtfsZip(): Buffer {
  const zip = new AdmZip();
  zip.addFile(
    'agency.txt',
    Buffer.from('agency_id,agency_name,agency_url,agency_timezone\nDTC,Delhi Transport Corp,https://dtc.delhi.gov.in,Asia/Kolkata\n')
  );
  zip.addFile(
    'stops.txt',
    Buffer.from(
      [
        'stop_id,stop_name,stop_lat,stop_lon',
        'S1,Kashmere Gate ISBT,28.6675,77.2282',
        'S2,Connaught Place,28.6315,77.2167',
        'S3,India Gate,28.6129,77.2295',
        'BAD,Broken Stop,999,200',
        'NULLISLAND,Zero Island,0,0',
      ].join('\n')
    )
  );
  zip.addFile(
    'routes.txt',
    Buffer.from(
      [
        'route_id,agency_id,route_short_name,route_long_name,route_type,route_color',
        'R1,DTC,101,Kashmere Gate - India Gate,3,2563EB',
        'R2,DTC,E-202,Connaught Place Express,700,invalidcolor',
        'M1,DTC,YELLOW,Metro Line,1,FFFF00',
      ].join('\n')
    )
  );
  zip.addFile(
    'trips.txt',
    Buffer.from(
      [
        'route_id,service_id,trip_id,trip_headsign,direction_id,shape_id',
        'R1,WD,T1,India Gate,0,SH1',
        'R1,WD,T2,Kashmere Gate,1,SH1',
        'R2,WD,T3,India Gate,0,',
        'M1,WD,TM1,Metro Trip,0,',
      ].join('\n')
    )
  );
  zip.addFile(
    'stop_times.txt',
    Buffer.from(
      [
        'trip_id,arrival_time,departure_time,stop_id,stop_sequence',
        'T1,08:00:00,08:00:00,S1,1',
        'T1,08:15:00,08:16:00,S2,2',
        'T1,08:30:00,08:30:00,S3,3',
        'T2,09:00:00,09:00:00,S3,1',
        'T2,09:30:00,09:30:00,S1,2',
        'T3,10:00:00,10:00:00,S2,1',
        'T3,10:12:00,10:12:00,S3,2',
      ].join('\n')
    )
  );
  zip.addFile(
    'shapes.txt',
    Buffer.from(
      [
        'shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence',
        'SH1,28.6675,77.2282,1',
        'SH1,28.6315,77.2167,2',
        'SH1,28.6129,77.2295,3',
      ].join('\n')
    )
  );
  return zip.toBuffer();
}

describe('Security & validation helpers', () => {
  test('isSafePublicHttpUrl rejects loopback/private/non-http URLs', () => {
    assert.equal(isSafePublicHttpUrl('https://maps.reclaim.city/delhi/rt/vehicle_positions.pb'), true);
    assert.equal(isSafePublicHttpUrl('http://127.0.0.1:8080/secret'), false);
    assert.equal(isSafePublicHttpUrl('http://localhost/admin'), false);
    assert.equal(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isSafePublicHttpUrl('file:///etc/passwd'), false);
    assert.equal(isSafePublicHttpUrl('javascript:alert(1)'), false);
  });

  test('isValidFeedId / isValidCoord / isValidBbox validate bounds strictly', () => {
    assert.equal(isValidFeedId('delhi'), true);
    assert.equal(isValidFeedId('kerala-ksrtc'), true);
    assert.equal(isValidFeedId('../etc/passwd'), false);
    assert.equal(isValidCoord(28.61, 77.21), true);
    assert.equal(isValidCoord(0, 0), false);
    assert.equal(isValidCoord(91, 77), false);
    assert.equal(isValidBbox(28.4, 76.8, 28.9, 77.3), true);
    assert.equal(isValidBbox(29.0, 76.8, 28.4, 77.3), false);
  });

  test('redactSecrets strips API keys from errors and query strings', () => {
    const out = redactSecrets('Fetch failed https://otd.delhi.gov.in/feed?key=SUPER_SECRET_123&x=1', [
      'SUPER_SECRET_123',
    ]);
    assert.equal(out.includes('SUPER_SECRET_123'), false);
    assert.equal(out.includes('[REDACTED]'), true);
  });
});

describe('Catalog normalization', () => {
  test('parses actual India_GTFS source object, realtime object, keeps RT-only feed, excludes metro-only', () => {
    const parsed = parseCatalogPayload(
      {
        generated: '2026-12-22T06:58:09Z',
        feeds: [
          {
            id: 'delhi',
            name: 'Delhi (DTC and cluster buses)',
            state: 'Delhi',
            path: 'delhi/bus.zip',
            download: 'https://raw.githubusercontent.com/reclaimchennai/India_GTFS/main/delhi/bus.zip',
            modes: ['bus'],
            agencies: ['DTC'],
            routes: 2554,
            stops: 6812,
            bytes: 20792041,
            source: { name: 'Delhi Open Transit', url: 'https://delhi.transportstack.in/', licence: 'ODbL' },
            realtime: {
              vehicle_positions: 'https://maps.reclaim.city/delhi/rt/vehicle_positions.pb',
              trip_updates: 'https://maps.reclaim.city/delhi/rt/trip_updates.pb',
              status: 'https://maps.reclaim.city/delhi/rt/status.json',
            },
          },
          {
            id: 'osrtc',
            name: 'OSRTC',
            state: 'Odisha',
            modes: ['bus'],
            bytes: null,
            source: { name: 'OSRTC Track a Bus', licence: null },
            realtime: {
              vehicle_positions: 'https://maps.reclaim.city/osrtc/rt/vehicle_positions.pb',
            },
          },
          {
            id: 'custom-rt-only',
            name: 'Custom RT Only',
            state: 'Test',
            modes: ['bus'],
            bytes: null,
            source: { name: 'Agency RT', licence: null },
            realtime: {
              vehicle_positions: 'https://maps.reclaim.city/custom/rt/vehicle_positions.pb',
            },
          },
          {
            id: 'delhi-india-metro',
            name: 'Delhi Metro',
            state: 'Delhi',
            modes: ['metro'],
            realtime: {
              service_alerts: 'https://metro.reclaim.city/rt/delhi/service_alerts.pb',
            },
          },
        ],
      },
      'https://example.com/feeds.json',
      'https://example.com/'
    );

    assert.equal(parsed.coveredBusFeeds.length, 3);
    const delhi = parsed.coveredBusFeeds.find((f) => f.id === 'delhi')!;
    assert.equal(delhi.source, 'Delhi Open Transit');
    assert.equal(delhi.license, 'ODbL');
    assert.equal(delhi.hasLiveFeed, true);
    assert.equal(delhi.tripUpdatesUrl, 'https://maps.reclaim.city/delhi/rt/trip_updates.pb');

    const osrtc = parsed.coveredBusFeeds.find((f) => f.id === 'osrtc')!;
    assert.equal(osrtc.hasStaticFeed, true);
    assert.equal(osrtc.zipUrl, 'https://maps.reclaim.city/osrtc/rt/gtfs.zip');
    assert.equal(osrtc.hasLiveFeed, true);

    const rtOnly = parsed.coveredBusFeeds.find((f) => f.id === 'custom-rt-only')!;
    assert.equal(rtOnly.hasStaticFeed, false);
    assert.equal(rtOnly.hasLiveFeed, true);

    assert.equal(parsed.alertFeeds.length, 1);
    assert.equal(parsed.alertFeeds[0].id, 'delhi-india-metro');
  });
});

describe('GTFS ZIP parser & query store', () => {
  beforeEach(() => {
    clearCityCacheForTest();
  });

  test('filters bus route types (3, 700), rejects bad coords, computes origin/destination/distance/duration', async () => {
    const cache = await parseGtfsZipBuffer(buildSampleGtfsZip(), {
      id: 'delhi',
      name: 'Delhi',
      state: 'Delhi',
      source: 'Unit Test',
      license: 'MIT',
    });

    assert.equal(cache.stops.length, 3);
    assert.equal(cache.routes.length, 2);
    const r1 = cache.routesById.get('R1')!;
    assert.equal(r1.origin, 'Kashmere Gate ISBT');
    assert.equal(r1.destination, 'India Gate');
    assert.equal(r1.duration_min, 30);
    assert.ok((r1.distance_km || 0) > 5);
    assert.equal(cache.routesById.get('R2')!.route_color, '#2563EB');

    setCityCacheForTest(cache);
    const vp = queryViewport('delhi', { minLat: 28.6, minLng: 77.2, maxLat: 28.7, maxLng: 77.25 });
    assert.equal(vp?.stops.length, 3);
    assert.equal(vp?.routes.length, 2);

    const search = searchRoutes('delhi', { q: '101', origin: 'kashmere', destination: 'india gate' });
    assert.equal(search?.total, 1);
    assert.equal(search?.routes[0].route_id, 'R1');

    const stopsFound = searchStops('delhi', 'connaught');
    assert.equal(stopsFound?.total, 1);
    assert.equal(stopsFound?.stops[0].stop_id, 'S2');

    const nearby = findNearbyStops('delhi', 28.6315, 77.2167, 500);
    assert.equal(nearby?.stops[0].stop_id, 'S2');
    assert.equal(nearby?.stops[0].distanceMeters, 0);
  });
});

describe('GTFS-Realtime protobuf decoding', () => {
  test('toUnixSec handles numbers, strings, millisecond timestamps, and Long-like objects', () => {
    assert.equal(toUnixSec(1797962487), 1797962487);
    assert.equal(toUnixSec('1797962487'), 1797962487);
    assert.equal(toUnixSec(1797962487000), 1797962487);
    assert.equal(toUnixSec({ toNumber: () => 1797962487 }), 1797962487);
    assert.equal(toUnixSec(0), null);
  });

  test('decodes VehiclePositions, deduplicates newest timestamp, classifies LIVE vs DELAYED, drops invalid coords', () => {
    const now = 1_800_000_000;
    const msg = GtfsRealtimeBindings.transit_realtime.FeedMessage.create({
      header: { gtfsRealtimeVersion: '2.0', timestamp: now },
      entity: [
        {
          id: 'e1-old',
          vehicle: {
            vehicle: { id: 'DL1PD0001', label: 'Bus 1', licensePlate: 'DL1PD0001' },
            trip: { tripId: 'T1', routeId: 'R1' },
            position: { latitude: 28.61, longitude: 77.21, bearing: 90, speed: 8.5 },
            timestamp: now - 300,
          },
        },
        {
          id: 'e1-new',
          vehicle: {
            vehicle: { id: 'DL1PD0001', label: 'Bus 1', licensePlate: 'DL1PD0001' },
            trip: { tripId: 'T1', routeId: 'R1' },
            position: { latitude: 28.62, longitude: 77.22, bearing: 100, speed: 10 },
            timestamp: now - 25,
          },
        },
        {
          id: 'e2-stale',
          vehicle: {
            vehicle: { id: 'DL1PD0002' },
            position: { latitude: 28.63, longitude: 77.23 },
            timestamp: now - 400,
          },
        },
        {
          id: 'e3-invalid',
          vehicle: {
            vehicle: { id: 'BADBUS' },
            position: { latitude: 0, longitude: 0 },
            timestamp: now - 10,
          },
        },
      ],
    });
    const bytes = GtfsRealtimeBindings.transit_realtime.FeedMessage.encode(msg).finish();
    const res = decodeVehiclePositionsBuffer(bytes, { nowSec: now, staleThresholdSec: 180 });

    assert.equal(res.vehicles.length, 2);
    assert.equal(res.droppedInvalid, 1);
    assert.equal(res.droppedDuplicate, 1);

    const bus1 = res.vehicles.find((v) => v.vehicleId === 'DL1PD0001')!;
    assert.ok(Math.abs(bus1.lat - 28.62) < 0.0001);
    assert.equal(bus1.trackingStatus, 'LIVE');
    assert.equal(bus1.isStale, false);

    const bus2 = res.vehicles.find((v) => v.vehicleId === 'DL1PD0002')!;
    assert.equal(bus2.trackingStatus, 'DELAYED');
    assert.equal(bus2.isStale, true);
  });

  test('decodes TripUpdates and ServiceAlerts protobuf messages', () => {
    const now = 1_800_000_000;
    const tuMsg = GtfsRealtimeBindings.transit_realtime.FeedMessage.create({
      header: { gtfsRealtimeVersion: '2.0', timestamp: now },
      entity: [
        {
          id: 'tu-DL1PD0001',
          tripUpdate: {
            trip: { tripId: 'T1', routeId: 'R1' },
            stopTimeUpdate: [
              { stopSequence: 5, stopId: 'S2', arrival: { delay: 120, time: now + 300 } },
              { stopSequence: 6, stopId: 'S3', arrival: { delay: 180, time: now + 600 } },
            ],
          },
        },
      ],
    });
    const tuRes = decodeTripUpdatesBuffer(
      GtfsRealtimeBindings.transit_realtime.FeedMessage.encode(tuMsg).finish(),
      { nowSec: now }
    );
    assert.equal(tuRes.tripUpdates.length, 1);
    assert.equal(tuRes.tripUpdates[0].vehicleId, 'DL1PD0001');
    assert.equal(tuRes.tripUpdates[0].stopTimeUpdates[0].stopId, 'S2');

    const alertMsg = GtfsRealtimeBindings.transit_realtime.FeedMessage.create({
      header: { gtfsRealtimeVersion: '2.0', timestamp: now },
      entity: [
        {
          id: 'alert-1',
          alert: {
            headerText: { translation: [{ text: 'Route diversion near CP', language: 'en' }] },
            descriptionText: { translation: [{ text: 'Use alternate stop S2', language: 'en' }] },
            informedEntity: [{ routeId: 'R1' }],
          },
        },
      ],
    });
    const alertRes = decodeServiceAlertsBuffer(
      GtfsRealtimeBindings.transit_realtime.FeedMessage.encode(alertMsg).finish(),
      { nowSec: now }
    );
    assert.equal(alertRes.alerts.length, 1);
    assert.equal(alertRes.alerts[0].headerText, 'Route diversion near CP');
  });
});

describe('HTTP API endpoints & security', () => {
  let server: ReturnType<ReturnType<typeof createApp>['listen']>;
  let base = '';

  before(async () => {
    clearRealtimeCacheForTest();
    const sampleCache = await parseGtfsZipBuffer(buildSampleGtfsZip(), {
      id: 'testcity',
      name: 'Test City',
      state: 'Test State',
      source: 'Test',
      license: 'MIT',
    });
    setCityCacheForTest(sampleCache);
    const app = createApp();
    server = app.listen(0);
    const port = (server.address() as AddressInfo).port;
    base = `http://127.0.0.1:${port}`;
  });

  after(() => {
    server?.close();
  });

  test('GET /api/health returns security headers and status payload', async () => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    const json = (await res.json()) as { ok: boolean; syncedFeedsCount: number };
    assert.equal(json.ok, true);
    assert.ok(json.syncedFeedsCount >= 1);
  });

  test('POST /api/cities/:feedId/sync enforces structured auth codes for ADMIN_API_KEY and ALLOW_DEV_SYNC', async () => {
    const prevKey = process.env.ADMIN_API_KEY;
    const prevAllow = process.env.ALLOW_DEV_SYNC;
    try {
      delete process.env.ADMIN_API_KEY;
      delete process.env.ALLOW_DEV_SYNC;
      const disabledRes = await fetch(`${base}/api/cities/delhi/sync`, { method: 'POST' });
      assert.equal(disabledRes.status, 401);
      assert.equal(((await disabledRes.json()) as { code?: string }).code, 'SYNC_DISABLED');

      process.env.ADMIN_API_KEY = 'unit-test-secret-key';
      const missingKeyRes = await fetch(`${base}/api/cities/delhi/sync`, { method: 'POST' });
      assert.equal(missingKeyRes.status, 401);
      assert.equal(((await missingKeyRes.json()) as { code?: string }).code, 'ADMIN_KEY_REQUIRED');

      const wrongKeyRes = await fetch(`${base}/api/cities/delhi/sync`, {
        method: 'POST',
        headers: { 'x-admin-key': 'wrong-key' },
      });
      assert.equal(wrongKeyRes.status, 401);
      assert.equal(((await wrongKeyRes.json()) as { code?: string }).code, 'INVALID_ADMIN_KEY');

      // timingSafeEqualStrings helper check
      assert.equal(timingSafeEqualStrings('abc123', 'abc123'), true);
      assert.equal(timingSafeEqualStrings('abc123', 'abc124'), false);
      assert.equal(timingSafeEqualStrings('short', 'much-longer-string'), false);
    } finally {
      if (prevKey === undefined) delete process.env.ADMIN_API_KEY;
      else process.env.ADMIN_API_KEY = prevKey;
      if (prevAllow === undefined) delete process.env.ALLOW_DEV_SYNC;
      else process.env.ALLOW_DEV_SYNC = prevAllow;
    }
  });

  test('supplemental catalog feeds and classifyFeedHealth detect frozen upstream feeds as DELAYED', () => {
    const now = 1_800_000_000;
    const staleStatus = classifyFeedHealth(
      { ok: true, vehicles: 1380, feed_time: now - 8 * 86400, newest_fix_age_s: 22 },
      now,
      180
    );
    assert.equal(staleStatus.status, 'DELAYED');
    assert.ok((staleStatus.effectiveFixAgeSec || 0) >= 8 * 86400);

    const isoOnlyStale = classifyFeedHealth(
      { ok: true, vehicles: 50, generated_iso: new Date((now - 600) * 1000).toISOString() },
      now,
      180
    );
    assert.equal(isoOnlyStale.status, 'DELAYED');
    assert.ok((isoOnlyStale.effectiveFixAgeSec || 0) >= 600);

    const liveStatus = classifyFeedHealth(
      { ok: true, vehicles: 65, feed_time: now - 10, newest_fix: now - 45 },
      now,
      180
    );
    assert.equal(liveStatus.status, 'LIVE');
    assert.equal(liveStatus.effectiveFixAgeSec, 45);

    const emptyStatus = classifyFeedHealth({ ok: true, vehicles: 0, feed_time: now }, now, 180);
    assert.equal(emptyStatus.status, 'UNAVAILABLE');

    const parsed = parseCatalogPayload(
      {
        feeds: [
          { id: 'rjrtc', name: 'RSRTC', state: 'Rajasthan', modes: ['bus'], path: 'rajasthan/rsrtc/bus.zip' },
          { id: 'osrtc', name: 'OSRTC', state: 'Odisha', modes: ['bus'], bytes: null, realtime: { vehicle_positions: 'https://maps.reclaim.city/osrtc/rt/vehicle_positions.pb' } },
          { id: 'pune', name: 'Pune (PMPML)', state: 'Maharashtra', modes: ['bus'], path: 'maharashtra/pune/bus.zip' },
          {
            id: 'spoof',
            name: 'Spoofed Host',
            state: 'Test',
            modes: ['bus'],
            realtime: { vehicle_positions: 'https://evil.example/maps.reclaim.city/x/vehicle_positions.pb' },
          },
        ],
      },
      'https://example.com/feeds.json',
      'https://example.com/'
    );
    const rjrtc = parsed.coveredBusFeeds.find((f) => f.id === 'rjrtc')!;
    assert.equal(rjrtc.hasLiveFeed, true);
    assert.equal(rjrtc.vehiclesInfoUrl, 'https://maps.reclaim.city/rjrtc/rt/vehicles_info.json');
    const osrtc = parsed.coveredBusFeeds.find((f) => f.id === 'osrtc')!;
    assert.equal(osrtc.hasStaticFeed, true);
    assert.equal(osrtc.zipUrl, 'https://maps.reclaim.city/osrtc/rt/gtfs.zip');
    const pune = parsed.coveredBusFeeds.find((f) => f.id === 'pune')!;
    assert.equal(pune.hasLiveFeed, true);
    assert.ok(pune.note?.includes('DELAYED'));
    const spoof = parsed.coveredBusFeeds.find((f) => f.id === 'spoof')!;
    assert.equal(spoof.vehiclesInfoUrl, undefined);
  });

  test('isSafePublicHttpUrl blocks IPv4-mapped IPv6 and CGNAT addresses', () => {
    assert.equal(isSafePublicHttpUrl('http://[::ffff:127.0.0.1]/secret'), false);
    assert.equal(isSafePublicHttpUrl('http://[::ffff:169.254.169.254]/latest/meta-data/'), false);
    assert.equal(isSafePublicHttpUrl('http://[::]/admin'), false);
    assert.equal(isSafePublicHttpUrl('http://100.64.0.1/internal'), false);
  });

  test('route/stop/nearby/viewport endpoints validate input and return real data', async () => {
    assert.equal((await fetch(`${base}/api/cities/bad$id/routes`)).status, 400);
    assert.equal((await fetch(`${base}/api/cities/testcity/viewport?minLat=99&minLng=0&maxLat=10&maxLng=10`)).status, 400);
    assert.equal((await fetch(`${base}/api/cities/testcity/viewport?minLat=&minLng=&maxLat=&maxLng=`)).status, 400);
    assert.equal((await fetch(`${base}/api/cities/testcity/live?minLat=&minLng=&maxLat=&maxLng=`)).status, 400);

    const routesRes = await fetch(`${base}/api/cities/testcity/routes?q=101`);
    assert.equal(routesRes.status, 200);
    const routesJson = (await routesRes.json()) as { total: number; routes: { route_id: string }[] };
    assert.equal(routesJson.total, 1);
    assert.equal(routesJson.routes[0].route_id, 'R1');

    const detailRes = await fetch(`${base}/api/cities/testcity/routes/R1`);
    assert.equal(detailRes.status, 200);
    const detailJson = (await detailRes.json()) as { trips: { stops: unknown[] }[] };
    assert.equal(detailJson.trips.length, 2);
    assert.equal(detailJson.trips[0].stops.length, 3);

    const nearbyRes = await fetch(`${base}/api/cities/testcity/stops/nearby?lat=28.6315&lng=77.2167&radius=2500`);
    assert.equal(nearbyRes.status, 200);
    const nearbyJson = (await nearbyRes.json()) as { stops: { stop_id: string }[] };
    assert.equal(nearbyJson.stops[0].stop_id, 'S2');

    assert.equal((await fetch(`${base}/api/nonexistent`)).status, 404);
  });
});
