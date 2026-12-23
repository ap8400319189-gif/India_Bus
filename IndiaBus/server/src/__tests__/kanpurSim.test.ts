import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  buildDirectionalStops,
  evaluateTripAtMinutes,
  getBusDetail,
  getIstTimeInfo,
  getRunningVehicles,
  searchCorridorBuses,
} from '../sim/engine.js';
import { clearGeocodeCache, resolvePlace } from '../sim/geocoder.js';
import {
  getKanpurSimProvider,
  resolveKanpurDataPath,
  validateAndBuildDataset,
} from '../sim/kanpurProvider.js';
import { createKanpurSimRouter } from '../sim/routes.js';
import { SIMULATED_DISCLAIMER, SIMULATED_TRACKING_STATUS } from '../sim/types.js';

function istDate(dateStr: string, timeStr: string): Date {
  return new Date(`${dateStr}T${timeStr}+05:30`);
}

describe('Kanpur timetable simulation engine', () => {
  const provider = getKanpurSimProvider();
  const dataset = provider.getDataset();

  it('loads and validates expected Kanpur sample dataset totals', () => {
    assert.equal(dataset.routes.length, 31);
    assert.equal(dataset.buses.length, 970);
    assert.equal(dataset.knownStops.length, 39);
    const counts = { J: 0, G: 0, P: 0 };
    for (const b of dataset.buses) counts[b.type] += 1;
    assert.deepEqual(counts, { J: 219, G: 437, P: 314 });

    // Through-Kanpur routes (19, 39, 40)
    for (const rno of ['19', '39', '40']) {
      assert.equal(dataset.routeMap.get(rno)?.isThroughHub, true, `Route ${rno} should be through Kanpur`);
    }
    assert.equal(dataset.routeMap.get('10')?.isThroughHub, false);
    // Duplicate names stay distinct by route_no
    assert.equal(dataset.routeMap.get('15')?.name, dataset.routeMap.get('26')?.name);
    assert.notDeepEqual(dataset.routeMap.get('15')?.viaStops, dataset.routeMap.get('26')?.viaStops);
  });

  it('places service 11000 at 07:00 IST between Kanpur and Etawah (f ~ 0.952, near 26.770, 79.084)', () => {
    const res = getBusDetail(dataset, '11000', istDate('2026-12-23', '07:00:00'));
    assert.ok(res);
    assert.equal(res.detail.running, true);
    assert.ok(res.detail.position);
    const pos = res.detail.position;
    assert.equal(pos.prevStop, 'Kanpur');
    assert.equal(pos.nextStop, 'Etawah');
    assert.ok(Math.abs(pos.segmentFraction - 0.95238) < 0.002, `Expected ~0.952, got ${pos.segmentFraction}`);
    assert.ok(Math.abs(pos.lat - 26.770) < 0.003, `Expected lat ~26.770, got ${pos.lat}`);
    assert.ok(Math.abs(pos.lon - 79.084) < 0.003, `Expected lon ~79.084, got ${pos.lon}`);
    assert.equal(pos.trackingStatus, SIMULATED_TRACKING_STATUS);
    assert.equal(pos.simulated, true);
  });

  it('matches required running bus counts at 00:00, 12:00, and 20:00 IST', () => {
    assert.equal(getRunningVehicles(dataset, istDate('2026-12-23', '00:00:00')).totalRunning, 147);
    assert.equal(getRunningVehicles(dataset, istDate('2026-12-23', '12:00:00')).totalRunning, 272);
    assert.equal(getRunningVehicles(dataset, istDate('2026-12-23', '20:00:00')).totalRunning, 276);
  });

  it('handles midnight rollover: 11022 running at 00:00 and 10154 still running at exact 00:00', () => {
    const atMidnight = istDate('2026-12-23', '00:00:00');
    const b11022 = getBusDetail(dataset, '11022', atMidnight);
    const b10154 = getBusDetail(dataset, '10154', atMidnight);
    assert.ok(b11022?.detail.running);
    assert.equal(b11022?.detail.crossesMidnight, true);
    assert.equal(b11022?.detail.arrive, '00:16 +1');

    assert.ok(b10154?.detail.running, '10154 arrives at 00:00 +1 so e == duration_min must be running');
    assert.equal(b10154?.detail.position?.elapsedMin, 110);
    assert.equal(b10154?.detail.position?.nextStop, 'Kanpur');
    assert.equal(b10154?.detail.position?.minutesToNext, 0);

    // One minute later (00:01 IST), 10154 has finished while 11022 is still running
    const at0001 = istDate('2026-12-23', '00:01:00');
    assert.equal(getBusDetail(dataset, '10154', at0001)?.detail.running, false);
    assert.equal(getBusDetail(dataset, '11022', at0001)?.detail.running, true);
  });

  it('computes return-direction offsets before multiplying by factor for J/G/P and clamps 22107 interpolation', () => {
    const r10 = dataset.routeMap.get('10')!;
    // Route 10: Kanpur(0) -> Unnao(45) -> Lucknow(110)
    // Reverse: Lucknow(0) -> Unnao(110-45 = 65) -> Kanpur(110)
    const revJ = buildDirectionalStops(r10, 1, dataset.factors.J);
    assert.deepEqual(
      revJ.map((s) => s.name),
      ['Lucknow', 'Unnao', 'Kanpur']
    );
    assert.equal(revJ[0].offsetMin, 0);
    assert.ok(Math.abs(revJ[1].offsetMin - 65 * 0.9) < 1e-9);
    assert.ok(Math.abs(revJ[2].offsetMin - 110 * 0.9) < 1e-9);

    const revG = buildDirectionalStops(r10, 1, dataset.factors.G);
    assert.ok(Math.abs(revG[1].offsetMin - 65 * 1.05) < 1e-9);
    assert.ok(Math.abs(revG[2].offsetMin - 110 * 1.05) < 1e-9);

    const revP = buildDirectionalStops(r10, 1, dataset.factors.P);
    assert.equal(revP[1].offsetMin, 65);
    assert.equal(revP[2].offsetMin, 110);

    // Boundary: bus 22107 (Hardoi -> Kanpur, depart_min 1000, duration_min 200, unrounded 190*1.05 = 199.5)
    const b22107 = dataset.busMap.get('22107')!;
    const r22 = dataset.routeMap.get('22')!;
    const stateAtEnd = evaluateTripAtMinutes(b22107, r22, dataset.factors.G, 1200);
    assert.ok(stateAtEnd, '22107 must still be running at e = 200 == duration_min');
    assert.equal(stateAtEnd.elapsedMin, 200);
    assert.equal(stateAtEnd.clampedElapsedMin, 199.5);
    assert.equal(stateAtEnd.progress, 1);
    assert.equal(stateAtEnd.segmentFraction, 1);
    assert.equal(stateAtEnd.lat, 26.4499);
    assert.equal(stateAtEnd.lon, 80.3319);

    // Start boundary (e == 0)
    const b10000 = dataset.busMap.get('10000')!;
    const startState = evaluateTripAtMinutes(b10000, r10, dataset.factors.G, b10000.depart_min);
    assert.ok(startState);
    assert.equal(startState.elapsedMin, 0);
    assert.equal(startState.progress, 0);
    assert.equal(startState.prevStop, 'Kanpur');
  });

  it('excludes passed buses and wrong-direction buses in corridor search, and returns 3 upcoming after midnight', () => {
    const kanpur = dataset.stopMap.get('kanpur')!;
    const lucknow = dataset.stopMap.get('lucknow')!;
    const unnao = dataset.stopMap.get('unnao')!;

    // Search Unnao -> Lucknow at 10:00 IST: returns running matches AND 3 upcoming services ordered by boarding time
    const res = searchCorridorBuses(dataset, istDate('2026-12-23', '10:00:00'), unnao, lucknow);
    assert.ok(res.matches.length > 0);
    assert.equal(res.upcoming.length, 3);
    assert.ok(res.upcoming.every((u) => u.running === false && u.statusLabel === 'not yet running'));
    assert.ok(res.upcoming[0].boardingWaitMin <= res.upcoming[1].boardingWaitMin);
    assert.ok(res.upcoming[1].boardingWaitMin <= res.upcoming[2].boardingWaitMin);
    for (const m of res.matches) {
      assert.ok(m.fromRoadKmApprox <= 15);
      assert.ok((m.toRoadKmApprox ?? 999) <= 15);
      assert.ok(m.remainingKmApprox >= 0);
      assert.ok(m.etaToBoardingMin >= 0);
      const bus = dataset.busMap.get(m.bus_no)!;
      // Specifically ensure wrong-direction (Lucknow -> Kanpur) is excluded
      assert.notEqual(`${bus.from}->${bus.to}`, 'Lucknow->Kanpur');
      // Ensure already passed trips are excluded
      const detail = getBusDetail(dataset, m.bus_no, istDate('2026-12-23', '10:00:00'))!.detail;
      assert.ok(detail.running);
      assert.ok(!detail.stops.some((s) => s.name === 'Unnao' && s.state === 'passed' && detail.position!.prevStop !== 'Unnao'));
    }

    // At 02:30 IST, no Kanpur -> Lucknow bus is running yet; should return 3 upcoming services clearly marked
    const nightRes = searchCorridorBuses(dataset, istDate('2026-12-23', '02:30:00'), kanpur, lucknow);
    assert.equal(nightRes.matches.length, 0);
    assert.equal(nightRes.upcoming.length, 3);
    assert.ok(nightRes.upcoming.every((u) => u.running === false && u.statusLabel === 'not yet running'));
    // Sorted chronologically
    assert.ok(nightRes.upcoming[0].boardingWaitMin <= nightRes.upcoming[1].boardingWaitMin);
    assert.ok(nightRes.upcoming[1].boardingWaitMin <= nightRes.upcoming[2].boardingWaitMin);
  });

  it('always returns next 3 departing-later services alongside running matches (Kanpur to Lucknow at 12:35 IST includes 10026)', () => {
    const kanpur = dataset.stopMap.get('kanpur')!;
    const lucknow = dataset.stopMap.get('lucknow')!;
    const res = searchCorridorBuses(dataset, istDate('2026-12-23', '12:35:00'), kanpur, lucknow);

    assert.ok(res.matches.length > 0, 'Expected running Kanpur -> Lucknow matches at 12:35 IST');
    assert.equal(res.upcoming.length, 3, 'Expected next 3 not-yet-departed services alongside running matches');
    assert.ok(res.upcoming.every((u) => u.running === false && u.statusLabel === 'not yet running'));
    assert.ok(
      res.upcoming.some((u) => u.serviceNo === '10026'),
      `Expected service 10026 (12:40 IST) in departing later list, got: ${res.upcoming.map((u) => u.serviceNo).join(', ')}`
    );
    assert.ok(res.upcoming[0].boardingWaitMin <= res.upcoming[1].boardingWaitMin);
    assert.ok(res.upcoming[1].boardingWaitMin <= res.upcoming[2].boardingWaitMin);
    // Ensure departing-later trips are distinct from running matches
    const runningIds = new Set(res.matches.map((m) => m.serviceNo));
    assert.ok(res.upcoming.every((u) => !runningIds.has(u.serviceNo)));
  });

  it('produces identical results when process TZ is not Asia/Kolkata', () => {
    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    const serverRoot = path.resolve(thisDir, '../..');
    const script = `
      import { getKanpurSimProvider } from './src/sim/kanpurProvider.ts';
      import { getRunningVehicles, getBusDetail } from './src/sim/engine.ts';
      const d = getKanpurSimProvider().getDataset();
      const t00 = new Date('2026-12-23T00:00:00+05:30');
      const t07 = new Date('2026-12-23T07:00:00+05:30');
      const t20 = new Date('2026-12-23T20:00:00+05:30');
      const b = getBusDetail(d, '11000', t07).detail.position;
      console.log(JSON.stringify({
        c00: getRunningVehicles(d, t00).totalRunning,
        c20: getRunningVehicles(d, t20).totalRunning,
        lat: b.lat, lon: b.lon, f: b.segmentFraction,
      }));
    `;
    const nyOut = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: serverRoot,
      env: { ...process.env, TZ: 'America/New_York' },
      encoding: 'utf8',
    });
    const utcOut = execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: serverRoot,
      env: { ...process.env, TZ: 'UTC' },
      encoding: 'utf8',
    });
    assert.equal(nyOut.trim(), utcOut.trim());
    const parsed = JSON.parse(nyOut.trim());
    assert.equal(parsed.c00, 147);
    assert.equal(parsed.c20, 276);
    assert.ok(Math.abs(parsed.f - 0.95238) < 0.002);
    assert.equal(getIstTimeInfo(istDate('2026-12-23', '07:00:00')).minutesOfDay, 420);
  });

  it('rejects malformed timetable JSON during startup validation', () => {
    const raw = JSON.parse(fs.readFileSync(resolveKanpurDataPath(), 'utf8'));
    const meta = { providerId: 'test', label: 'Test', hubCity: 'Kanpur' };

    const dupBus = structuredClone(raw);
    dupBus.buses[1].bus_no = dupBus.buses[0].bus_no;
    assert.throws(() => validateAndBuildDataset(dupBus, meta), /Duplicate bus_no/);

    const badRoute = structuredClone(raw);
    badRoute.buses[0].route_no = '999';
    assert.throws(() => validateAndBuildDataset(badRoute, meta), /unknown route_no/);

    const badOffset = structuredClone(raw);
    badOffset.routes[0].stops[1].base_offset_min = 0;
    assert.throws(() => validateAndBuildDataset(badOffset, meta), /non-increasing/);

    const badCoord = structuredClone(raw);
    badCoord.routes[0].stops[0].lat = 0;
    badCoord.routes[0].stops[0].lon = 0;
    assert.throws(() => validateAndBuildDataset(badCoord, meta), /invalid coordinates/);

    const badDur = structuredClone(raw);
    badDur.buses[0].duration_min += 5;
    assert.throws(() => validateAndBuildDataset(badDur, meta), /duration_min/);

    const badArr = structuredClone(raw);
    badArr.buses[0].arrive = '23:59';
    assert.throws(() => validateAndBuildDataset(badArr, meta), /arrive/);
  });

  it('uses known stops without Nominatim and caches/handles Nominatim failures cleanly', async () => {
    clearGeocodeCache();
    let nominatimCalls = 0;
    const mockFetch = async (q: string) => {
      nominatimCalls += 1;
      if (q.includes('Nowhere')) return [];
      return [{ lat: '26.4725', lon: '80.3490', display_name: 'Swaroop Nagar, Kanpur, Uttar Pradesh, India' }];
    };

    const known = await resolvePlace(dataset, { name: 'kanpur' }, mockFetch);
    assert.equal(known.source, 'known_stop');
    assert.equal(nominatimCalls, 0);

    const ext1 = await resolvePlace(dataset, { name: 'Swaroop Nagar' }, mockFetch);
    assert.equal(ext1.source, 'nominatim');
    assert.equal(nominatimCalls, 1);

    // Cached repeat makes zero additional Nominatim calls
    const ext2 = await resolvePlace(dataset, { name: 'swaroop nagar' }, mockFetch);
    assert.equal(ext2.source, 'nominatim');
    assert.equal(nominatimCalls, 1);

    await assert.rejects(() => resolvePlace(dataset, { name: 'NowhereXYZ123' }, mockFetch), /Could not find/);
  });
});

describe('Kanpur simulation HTTP API', () => {
  it('serves /api/sim/kanpur endpoints with simulated: true, validation, and zero live pollution', async () => {
    const provider = getKanpurSimProvider();
    const app = express();
    app.use(
      '/api/sim/kanpur',
      createKanpurSimRouter(provider, {
        clock: () => istDate('2026-12-23', '07:00:00'),
        nominatimFetch: async () => [],
      })
    );

    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/api/sim/kanpur`;

    try {
      const routesRes = await fetch(`${base}/routes`);
      assert.equal(routesRes.status, 200);
      const routesJson = await routesRes.json();
      assert.equal(routesJson.simulated, true);
      assert.equal(routesJson.trackingStatus, SIMULATED_TRACKING_STATUS);
      assert.equal(routesJson.note, SIMULATED_DISCLAIMER);
      assert.equal(routesJson.totalRoutes, 31);
      assert.equal(routesJson.totalDailyTrips, 970);

      const vehRes = await fetch(`${base}/vehicles?type=J&reaching=Kanpur`);
      assert.equal(vehRes.status, 200);
      const vehJson = await vehRes.json();
      assert.equal(vehJson.simulated, true);
      assert.ok(vehJson.vehicles.every((v: { type: string; upcomingStops: string[] }) => v.type === 'J' && v.upcomingStops.includes('Kanpur')));

      const badType = await fetch(`${base}/vehicles?type=rocket`);
      assert.equal(badType.status, 400);

      const badRoute = await fetch(`${base}/vehicles?route=999`);
      assert.equal(badRoute.status, 400);

      const detailRes = await fetch(`${base}/buses/11000`);
      assert.equal(detailRes.status, 200);
      const detailJson = await detailRes.json();
      assert.equal(detailJson.simulated, true);
      assert.equal(detailJson.bus.serviceNo, '11000');
      assert.ok(detailJson.bus.stops.length >= 2);
      assert.equal(detailJson.bus.running, true);

      const missingBus = await fetch(`${base}/buses/99999`);
      assert.equal(missingBus.status, 404);

      const searchRes = await fetch(`${base}/search?from=Kanpur&to=Lucknow`);
      assert.equal(searchRes.status, 200);
      const searchJson = await searchRes.json();
      assert.equal(searchJson.simulated, true);
      assert.match(searchJson.distanceNote, /approximate/i);

      const badSearch = await fetch(`${base}/search`);
      assert.equal(badSearch.status, 400);

      const sameSearch = await fetch(`${base}/search?from=Kanpur&to=Kanpur`);
      assert.equal(sameSearch.status, 400);
    } finally {
      server.close();
    }
  });
});
